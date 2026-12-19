import { useEffect, useRef } from 'react';
import { formatTime } from './monitoring';

function scaleLabel(value) {
  return String(Number(value.toFixed(2)));
}

function timeTicks(start, end, columns) {
  const duration = end - start;
  if (duration < 300000) {
    return Array.from({ length: columns + 1 }, (_, index) => {
      const time = start + index / columns * duration;
      return { time, label: formatTime(time) };
    });
  }

  const target = duration / 60000 / columns;
  const step = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240]
    .find((minutes) => minutes >= target) ?? Math.ceil(target / 60) * 60;
  const ticks = [];
  for (let minute = Math.ceil(start / 60000 / step) * step; minute * 60000 <= end; minute += step) {
    ticks.push({ time: minute * 60000, label: `${minute} min` });
  }
  return ticks;
}

/**
 * Supports either a single series (`points`, `color`, `unit`) or
 * multiple normalized overlay series (`multiSeries`: [{ id, label, color, unit, points, range: [min, max] }]).
 */
export default function TrendChart({
  points = [],
  unit = '',
  color = '#16a34a',
  title = '',
  playbackTime,
  events = [],
  bounds,
  threshold,
  fill = false,
  multiSeries = null,
}) {
  const chartRef = useRef(null);
  const isMulti = Array.isArray(multiSeries) && multiSeries.length > 0;
  const hasPoints = isMulti
    ? multiSeries.some((s) => s.points.some(({ value }) => Number.isFinite(value)))
    : points.some(({ value }) => Number.isFinite(value));

  useEffect(() => {
    const canvas = chartRef.current;
    if (!canvas || !hasPoints) return;

    function draw() {
      const { width, height } = canvas.getBoundingClientRect();
      if (width < 80 || height < 80) return;
      const resolution = window.devicePixelRatio || 1;
      canvas.width = width * resolution;
      canvas.height = height * resolution;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.scale(resolution, resolution);

      const basePoints = isMulti ? multiSeries[0].points : points;
      if (!basePoints.length) return;
      const start = basePoints[0].time;
      const end = Math.max(start + 1000, basePoints.at(-1).time);

      const left = 48;
      const right = width - 20;
      const top = 17;
      const bottom = height - 37;
      const x = (time) => left + (time - start) / (end - start) * (right - left);

      context.font = '500 11px "IBM Plex Sans", system-ui, sans-serif';
      context.textBaseline = 'middle';

      let min = 0;
      let max = 100;
      if (!isMulti) {
        const values = points.map(({ value }) => value).filter(Number.isFinite);
        const low = Math.min(...values);
        const high = Math.max(...values);
        const padding = Math.max((high - low) * 0.16, unit === '%' || unit === 'bpm' ? 1 : 0.01);
        min = bounds?.[0] ?? low - padding;
        max = bounds?.[1] ?? high + padding;
      }
      const y = (value) => bottom - (value - min) / (max - min) * (bottom - top);

      const rows = fill || isMulti ? 5 : 4;
      for (let tick = 0; tick <= rows; tick += 1) {
        const fraction = tick / rows;
        const row = top + fraction * (bottom - top);
        context.strokeStyle = '#eceae0';
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(left, row);
        context.lineTo(right, row);
        context.stroke();
        context.fillStyle = '#5a626a';
        context.textAlign = 'right';
        const labelVal = isMulti ? `${Math.round(100 - fraction * 100)}%` : scaleLabel(max - fraction * (max - min));
        context.fillText(labelVal, left - 10, row);
      }

      for (const { time, label } of timeTicks(start, end, width > 440 ? 5 : 3)) {
        const column = x(time);
        context.strokeStyle = '#f2f0e8';
        context.beginPath();
        context.moveTo(column, top);
        context.lineTo(column, bottom);
        context.stroke();
        context.fillStyle = '#5a626a';
        context.textAlign = 'center';
        context.fillText(label, column, bottom + 18);
      }

      context.save();
      context.beginPath();
      context.rect(left - 2, top, right - left + 4, bottom - top);
      context.clip();

      if (isMulti) {
        for (const s of multiSeries) {
          const [sMin, sMax] = s.range;
          const visible = playbackTime === undefined
            ? s.points
            : s.points.filter(({ time }) => time <= playbackTime);
          context.strokeStyle = s.color;
          context.lineWidth = s.id === 'score' ? 2.8 : 1.9;
          context.lineJoin = 'round';
          context.lineCap = 'round';
          context.beginPath();
          let started = false;
          let lastPt = null;
          for (const pt of visible) {
            if (!Number.isFinite(pt.value)) {
              started = false;
              continue;
            }
            const norm = Math.max(0, Math.min(100, ((pt.value - sMin) / (sMax - sMin)) * 100));
            const px = x(pt.time);
            const py = y(norm);
            if (!started) {
              context.moveTo(px, py);
              started = true;
            } else {
              context.lineTo(px, py);
            }
            lastPt = { px, py };
          }
          context.stroke();
          if (lastPt) {
            context.fillStyle = s.color;
            context.beginPath();
            context.arc(lastPt.px, lastPt.py, s.id === 'score' ? 4 : 3, 0, Math.PI * 2);
            context.fill();
          }
        }
      } else {
        if (threshold !== undefined) {
          const threshY = y(threshold);
          context.fillStyle = 'rgba(239, 68, 68, 0.08)';
          context.fillRect(left, top, right - left, Math.max(0, threshY - top));
          context.fillStyle = 'rgba(34, 197, 94, 0.06)';
          context.fillRect(left, threshY, right - left, Math.max(0, bottom - threshY));
        }

        const visible = playbackTime === undefined
          ? points
          : points.filter(({ time }) => time <= playbackTime);
        const intervals = points.slice(1).map(({ time }, index) => time - points[index].time)
          .filter((interval) => interval > 0).sort((a, b) => a - b);
        const gapLimit = (intervals[Math.floor(intervals.length / 2)] || Infinity) * 3;
        const segments = [];
        let segment = [];
        for (const point of visible) {
          if (!Number.isFinite(point.value) || (segment.length && point.time - segment.at(-1).time > gapLimit)) {
            if (segment.length) segments.push(segment);
            segment = [];
          }
          if (Number.isFinite(point.value)) segment.push(point);
        }
        if (segment.length) segments.push(segment);

        if (fill) {
          const wash = context.createLinearGradient(0, top, 0, bottom);
          wash.addColorStop(0, '#16a34a36');
          wash.addColorStop(1, '#16a34a05');
          context.fillStyle = wash;
          for (const run of segments) {
            if (run.length < 2) continue;
            context.beginPath();
            context.moveTo(x(run[0].time), bottom);
            for (const point of run) context.lineTo(x(point.time), y(point.value));
            context.lineTo(x(run.at(-1).time), bottom);
            context.closePath();
            context.fill();
          }
        }

        if (threshold !== undefined) {
          context.strokeStyle = '#dc2626';
          context.lineWidth = 1.5;
          context.setLineDash([5, 4]);
          context.beginPath();
          context.moveTo(left, y(threshold));
          context.lineTo(right, y(threshold));
          context.stroke();
          context.setLineDash([]);
        }
        context.strokeStyle = color;
        context.lineWidth = 2.3;
        context.lineJoin = 'round';
        context.lineCap = 'round';
        context.beginPath();
        for (const [first, ...rest] of segments) {
          context.moveTo(x(first.time), y(first.value));
          if (!rest.length) context.lineTo(x(first.time) + 0.1, y(first.value));
          for (const point of rest) context.lineTo(x(point.time), y(point.value));
        }
        context.stroke();
      }

      if (playbackTime !== undefined && playbackTime < end) {
        context.strokeStyle = '#64748b';
        context.lineWidth = 1.2;
        context.setLineDash([4, 4]);
        context.beginPath();
        context.moveTo(x(playbackTime), top);
        context.lineTo(x(playbackTime), bottom);
        context.stroke();
        context.setLineDash([]);
      }
      for (const time of events) {
        context.strokeStyle = '#ca8a04';
        context.lineWidth = 1.8;
        context.setLineDash([3, 4]);
        context.beginPath();
        context.moveTo(x(time), top);
        context.lineTo(x(time), bottom);
        context.stroke();
        context.setLineDash([]);
      }
      context.restore();
    }

    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    const fontSet = document.fonts;
    fontSet?.addEventListener('loadingdone', draw);
    return () => {
      observer.disconnect();
      fontSet?.removeEventListener('loadingdone', draw);
    };
  }, [points, color, unit, hasPoints, playbackTime, events, bounds, threshold, fill, isMulti, multiSeries]);

  if (!hasPoints) return <div className="chart-empty">Waiting for {title.toLowerCase()} samples</div>;
  return <canvas ref={chartRef} className="trend-canvas" role="img" aria-label={`${title} over time, in ${unit}`} />;
}

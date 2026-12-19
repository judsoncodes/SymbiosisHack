/** Decorative corrugated ventilator hose with a slow gas-flow trace. Purely visual. */
export function Hose({ d, reverse = false, delay = 0 }) {
  return (
    <g className="hose" fill="none" strokeLinecap="round">
      <path d={d} className="hose-edge" />
      <path d={d} className="hose-body" />
      <path d={d} className="hose-ribs" />
      <path d={d} className={`hose-flow ${reverse ? 'hose-flow-rev' : ''}`} style={{ animationDelay: `${delay}s` }} />
    </g>
  );
}

/** Two hoses entering the logo from the card edges, used on the landing hero. */
export function HeroPipes() {
  return (
    <svg className="hero-pipes" viewBox="0 0 560 340" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <Hose d="M-20 262 C 90 262, 150 250, 210 214" delay={0} />
      <Hose d="M580 78 C 470 78, 420 96, 356 142" reverse delay={-1.5} />
      <circle cx="210" cy="214" r="7" className="hose-cap" />
      <circle cx="356" cy="142" r="7" className="hose-cap" />
    </svg>
  );
}

/** A long hose that runs along the top edge of a panel. */
export function EdgePipe() {
  return (
    <svg className="edge-pipe" viewBox="0 0 1200 28" preserveAspectRatio="none" aria-hidden="true">
      <Hose d="M-10 14 C 200 14, 260 6, 420 6 S 700 22, 860 22 S 1100 8, 1210 8" />
    </svg>
  );
}

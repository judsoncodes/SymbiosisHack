import json, sys, numpy as np, pandas as pd, pathlib
S=sys.argv[1]
R=json.load(open(S+"/vdb_all.json"))
H=pathlib.Path.home()/"SymbHackss-data"
cs=pd.read_csv(H/"vitaldb"/"cases.csv").set_index("caseid")
print("cases scanned",len(R))
use=[r for r in R if r.get("usable")]
print("usable (>=60 min ventilated, vt+rr+spo2):",len(use), "reasons unusable:", pd.Series([r.get("reason","no data") for r in R if not r.get("usable")]).value_counts().to_dict())
subj=set(cs.loc[[r["case"] for r in use],"subjectid"]); print("distinct subjects (usable)",len(subj))
hrs=sum(r["span_seconds"] for r in use)/3600; print("ventilated span total h %.0f; median min %.0f; min %.0f; max %.0f"%(hrs,np.median([r['span_seconds'] for r in use])/60,min(r['span_seconds'] for r in use)/60,max(r['span_seconds'] for r in use)/60))
withco2=[r for r in use if r["has_etco2"]]; print("usable with any etco2 track",len(withco2))
miss=pd.DataFrame([r["miss"] for r in use]); print(miss.describe().loc[["mean","50%","max"]].round(2).to_string())
w=np.array([r["span_seconds"] for r in use]); 
for k in miss: print(k,"duration-weighted %.2f"%np.average(miss[k],weights=w))
print("cases w/ etco2 track but valid <50%:", int(sum(1 for r in withco2 if r["miss"]["etco2_valid_pct"]<50)))
dts=pd.DataFrame([r["dt"] for r in R if "dt" in r]); print("median sampling dt s",dts.median().round(2).to_dict())
# events
def summarise(kind, pool):
    pts=set();pts_unc=set();ep=0;ep_unc=0;ev=0;raw=0;reasons={};pts_clean=set();ep_clean=0;dur=[]
    for r in pool:
        d=r[kind]; ev+=len(d["events"]); raw+=d["raw_event_count"]
        for (s,e),u in zip(d["episodes"],d["uncertain"]):
            ep+=1; dur.append((e-s)/60)
            if u:
                ep_unc+=1; pts_unc.add(r["case"])
                for x in u: reasons[x]=reasons.get(x,0)+1
            else: ep_clean+=1; pts_clean.add(r["case"])
            pts.add(r["case"])
    sj=lambda p:len(set(cs.loc[list(p),"subjectid"])) if p else 0
    return dict(events_pre_merge=ev, raw_no_plausibility=raw, episodes=ep, episodes_unflagged=ep_clean, episodes_uncertain=ep_unc, cases_with_ep=len(pts), subjects_with_ep=sj(pts), cases_unflagged=len(pts_clean), subjects_unflagged=sj(pts_clean), reasons=reasons, median_ep_min=float(np.median(dur)) if dur else None)
print("SPO2",summarise("spo2",use))
print("ETCO2 (cases with etco2 track)",summarise("etco2",withco2))
# overlap
cs_sp={r["case"] for r in use if r["spo2"]["episodes"]}; cs_co={r["case"] for r in withco2 if r["etco2"]["episodes"]}
print("cases spo2 ep",len(cs_sp),"etco2 ep",len(cs_co),"both",len(cs_sp&cs_co),"either",len(cs_sp|cs_co))
# temporal overlap: etco2 episode within 60 min before/after spo2 episode
near=0;tot=0;nearsame=0
for r in withco2:
    for (s,e) in r["etco2"]["episodes"]:
        tot+=1
        if any(not(e+3600<s2 or s2+0>e+3600 and False) and (s2<=e+3600 and e2>=s-3600) for (s2,e2) in r["spo2"]["episodes"]): near+=1
print("etco2 episodes with an spo2 episode within +-60min:",near,"of",tot)
near=0;tot=0
for r in withco2:
    for (s,e) in r["spo2"]["episodes"]:
        tot+=1
        if any((s2<=e+3600 and e2>=s-3600) for (s2,e2) in r["etco2"]["episodes"]): near+=1
print("spo2 episodes with an etco2 episode within +-60min:",near,"of",tot)
# repo definition
print("repo minute-level (spo2<90>=2min / etco2>=50>=3min): hypox runs",sum(r["repo_def"]["hypox"] for r in use),"cases",sum(1 for r in use if r["repo_def"]["hypox"]),"; hyperc runs",sum(r["repo_def"]["hyperc"] for r in use),"cases",sum(1 for r in use if r["repo_def"]["hyperc"]))
# zero fraction
print("etco2 zero pct mean",np.mean([r["etco2"]["zero_pct"] for r in withco2]), "spo2 zero pct mean",np.mean([r["spo2"]["zero_pct"] for r in use]))
# track availability
tr={}
for r in R:
    for k,v in r["tracks"].items():
        if v>60: tr[k]=tr.get(k,0)+1
print("tracks nonempty (>60B) among scanned:",{k:tr[k] for k in sorted(tr,key=lambda x:-tr[x])})
# sub-population: cases with both etco2 valid>=80% and spo2 valid>=80%
both=[r for r in use if r["miss"]["etco2_valid_pct"]>=80 and r["miss"]["spo2_valid_pct"]>=80]; print("cases with both signals >=80% valid:",len(both))
# per-patient event-rate for etco2 proportion with >=1 episode among those with good etco2
good=[r for r in both]; print("among them: spo2 ep cases",sum(1 for r in good if r["spo2"]["episodes"]),"etco2 ep cases",sum(1 for r in good if r["etco2"]["episodes"]))
print("episodes in 'both' pool: spo2",sum(len(r["spo2"]["episodes"]) for r in good),"etco2",sum(len(r["etco2"]["episodes"]) for r in good))
# single-defn: episodes >=1 per case distribution
print("etco2 episodes/case dist",pd.Series([len(r["etco2"]["episodes"]) for r in withco2]).value_counts().sort_index().head(8).to_dict())
print("spo2 episodes/case dist",pd.Series([len(r["spo2"]["episodes"]) for r in use]).value_counts().sort_index().head(8).to_dict())

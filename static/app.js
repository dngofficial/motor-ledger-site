import {limits, PriceModel, scoreCsv} from "./inference.js";

const $ = id => document.getElementById(id);
const form = $("listing");
const usd = n => n == null ? "—" : new Intl.NumberFormat("en-US", {style:"currency", currency:"USD", maximumFractionDigits:0}).format(n);
const fmt = n => n.toLocaleString("en-US");
const signed = n => n == null ? "—" : (n < 0 ? "−" : n > 0 ? "+" : "") + usd(Math.abs(n));
const labels = {make:"Make", age:"Age at listing (years)", mileage:"Odometer (mi)", asking_price:"Seller’s ask ($)",
  drivetrain:"Drivetrain", fuel_type:"Fuel type", transmission:"Transmission", engine_l:"Engine size (L)",
  mpg:"Combined fuel economy (MPG)", turbo:"Turbocharged", hybrid_engine:"Hybrid engine", accident:"Accident / damage",
  one_owner:"One owner", personal_use:"Personal use only", seller_rating:"Seller rating (1–5)",
  reviews:"Driver review count", exterior:"Exterior color", interior:"Interior color"};
let model, scored, lastListing, axis="mileage", csvRows=[], csvRevision=0;
function errorAt(id, message="") { $(id).textContent=message; $(id).hidden=!message; }
function view(key) {
  if (!["price","batch","notes"].includes(key)) key="price";
  document.querySelectorAll(".view").forEach(el=>el.hidden=el.id!==key);
  document.querySelectorAll("[data-view]").forEach(btn=>{
    if(btn.dataset.view===key) btn.setAttribute("aria-current","page"); else btn.removeAttribute("aria-current");
  });
}
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>{ location.hash=b.dataset.view; view(b.dataset.view); });
window.addEventListener("hashchange",()=>view(location.hash.slice(1)));
view(location.hash.slice(1));
function buildForm() {
  const {config} = model;
  const choices={...config.choices,make:config.makes, turbo:["No","Yes"],hybrid_engine:["No","Yes"]};
  ["accident","one_owner","personal_use"].forEach(k=>choices[k]=["Unknown","No","Yes"]);
  const mainKeys=["make","age","mileage","asking_price","drivetrain","fuel_type","transmission","engine_l"];
  for (const key of [...mainKeys,...Object.keys(labels).filter(k=>!mainKeys.includes(k))]) {
    const label=document.createElement("label");
    label.textContent=labels[key];
    const field=document.createElement(choices[key]?"select":"input");
    field.name=key;field.id="f-"+key;
    if(choices[key]) choices[key].forEach(v=>field.append(new Option(v,v)));
    else {
      field.type="number";[field.min,field.max,field.step]=limits[key];
      if(["age","mileage"].includes(key)) field.required=true;
      else field.placeholder=key==="asking_price"?"Optional":"Unknown";
    }
    label.append(field); $(mainKeys.includes(key)?"main-fields":"more-fields").append(label);
  }
  const guide=$("guide");
  const p=document.createElement("p");
  p.textContent="Use the example as a template. Age is elapsed years at listing. Mileage is the whole odometer reading. Asking price is optional. Use numbers without currency symbols or thousands separators.";
  guide.append(p);
  for(const [key,label] of Object.entries(labels)) {
    const line=document.createElement("div"), code=document.createElement("code");code.textContent=key;
    line.append(code,document.createTextNode(" — "+label+(choices[key]?" · "+choices[key].join(", "):"")));guide.append(line);
  }
  const defaults=document.createElement("p");
  defaults.textContent="Blank categories and history use Unknown. Blank turbo and hybrid flags use No. Missing reviews use zero, seller rating uses the training median, and missing MPG or engine size follows the model’s missing-value path.";guide.append(defaults);
}
function loadExample() {
  for(const [key,value] of Object.entries(model.config.example)) form.elements[key].value=value;
  $("age-window").value="1";$("mileage-window").value="15000";axis="mileage";$("advanced").open=false;
  syncAxis();return score(Object.fromEntries(new FormData(form)));
}
function score(listing) {
  try{
    const data=model.estimate(listing,+$("age-window").value,+$("mileage-window").value);
    scored=data;lastListing=listing;errorAt("form-error");
    $("estimate").textContent=usd(data.estimate);$("ask").textContent=usd(data.ask);
    const direction=data.gap>0?"above":data.gap<0?"below":"even";
    $("gap").textContent=data.gap==null?"Enter an ask to compare":(data.gap===0?"At estimate":usd(Math.abs(data.gap))+" "+direction+" ("+Math.abs(data.gap_percent).toFixed(1)+"%)");
    $("car-tag").textContent=data.make+" · "+data.age+" yr · "+fmt(data.mileage)+" mi";
    $("peer-count").textContent=fmt(data.peers.count);$("peer-median").textContent=usd(data.peers.median);
    $("peer-note").textContent=data.peers.count===0?"Widen a window to look for matches.":data.peers.count<10?"Small comparison group. Widen a window to check the median.":"The median describes this group. Individual trims and equipment can differ.";
    drawChart();
  }catch(e){errorAt("form-error",e.message);}
}
function syncAxis(){document.querySelectorAll("[data-axis]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.axis===axis)));}
document.querySelectorAll("[data-axis]").forEach(b=>b.onclick=()=>{axis=b.dataset.axis;syncAxis();if(scored)drawChart();});
function drawChart(){
  const rows=scored.series[axis], current=scored[axis], mileage=axis==="mileage";
  $("chart-caption").textContent=mileage?"Estimated asks at the same age and equipment. Orange marks the entered odometer.":"Estimated asks with the same mileage and equipment. Orange marks the entered age.";
  const w=600,h=170,x0=62,x1=563,y0=19,y1=134;
  const vals=rows.map(r=>r[1]),low=Math.min(...vals),high=Math.max(...vals);
  const tick=Math.max(100,Math.ceil((high-low || high*.04)/3/100)*100);
  const base=Math.floor(low/tick)*tick, top=Math.max(base+tick,Math.ceil(high/tick)*tick);
  const x=v=>x0+(x1-x0)*(v-rows[0][0])/(rows.at(-1)[0]-rows[0][0]);
  const y=v=>y1-(y1-y0)*(v-base)/(top-base);
  const ns="http://www.w3.org/2000/svg",el=(tag,attrs={},str)=>{const o=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>o.setAttribute(k,v));if(str!=null)o.textContent=str;return o;};
  const svg=el("svg",{viewBox:"0 0 "+w+" "+h,role:"img","aria-label":"Estimated asking price by "+axis+". "+rows.map(r=>fmt(r[0])+": "+usd(r[1])).join(". ")});
  for(let t=base;t<=top;t+=tick){svg.append(el("line",{x1:x0,x2:x1,y1:y(t),y2:y(t),stroke:"#dce5df"}),el("text",{x:x0-8,y:y(t)+4,"text-anchor":"end",fill:"#506362","font-size":12},usd(t)));}
  const points=rows.map(([a,b])=>x(a)+","+y(b)).join(" ");
  svg.append(el("polygon",{points:x0+","+y1+" "+points+" "+x1+","+y1,fill:"#168478","fill-opacity":.09}),el("polyline",{points,fill:"none",stroke:"#00756e","stroke-width":3}));
  for(const [a,b] of rows){
    const circ=el("circle",{cx:x(a),cy:y(b),r:a===current?6:4,fill:a===current?"#bf552a":"#00756e",stroke:"white","stroke-width":2,tabindex:0,"aria-label":fmt(a)+(mileage?" miles":" years")+", "+usd(b)});
    circ.append(el("title",{},fmt(a)+(mileage?" miles":" years")+" · "+usd(b)));
    svg.append(circ,el("text",{x:x(a),y:y1+22,"text-anchor":"middle",fill:"#506362","font-size":12},mileage?(fmt(a/1000)+"k mi"):(a+" yr")));
  }
  $("chart").replaceChildren(svg);
}
form.onsubmit=e=>{e.preventDefault();score(Object.fromEntries(new FormData(form)));};
$("reset").onclick=()=>loadExample();
["age-window","mileage-window"].forEach(id=>$(id).onchange=()=>{if(lastListing)score(lastListing);});
function clearBatch() { csvRows=[];$("export").disabled=true;$("batch-table").replaceChildren();errorAt("batch-error"); }
$("csv-file").onchange=()=>{csvRevision++;clearBatch();$("batch-status").textContent="Select Score file to analyze the chosen listings.";};
$("score-file").onclick=async()=>{
  clearBatch();const version=++csvRevision;
  try{
    const file=$("csv-file").files[0];
    if(!file) throw Error("Choose a CSV file first.");
    if(file.size>1000000)throw Error("Choose a file smaller than 1 MB.");
    $("batch-status").textContent="Scoring listings…";
    const source=await file.text();if(version!==csvRevision)return;
    csvRows=scoreCsv(model,source);
    const ok=csvRows.filter(r=>!r.error).length;
    $("batch-status").textContent=ok+" of "+csvRows.length+" listings scored. Difference is the seller’s ask minus the estimate.";
    const table=document.createElement("table"),head=table.createTHead().insertRow();
    ["Row","Make","Estimate","Ask","Difference","Status"].forEach(s=>{const th=document.createElement("th");th.textContent=s;head.append(th);});
    const body=table.createTBody();
    for(const r of csvRows){const tr=body.insertRow();[r.record,r.make||"—",usd(r.estimate),usd(r.ask),signed(r.gap),r.error||"Scored"].forEach(s=>tr.insertCell().textContent=s);}
    $("batch-table").replaceChildren(table);$("export").disabled=false;
  }catch(e){if(version===csvRevision){$("batch-status").textContent="No results for this file.";errorAt("batch-error",e.message);}}
};
$("export").onclick=()=>{
  const keys=["record","make","estimate","ask","gap","gap_percent","error"];
  const quote=v=>'"'+String(v??"").replaceAll('"','""')+'"';
  const lines=[keys.join(","),...csvRows.map(r=>keys.map(k=>quote(r[k])).join(","))];
  const url=URL.createObjectURL(new Blob([lines.join("\r\n")+"\r\n"],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="price_check_results.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
};
async function initialize() {
  try {
    const response = await fetch(new URL("./model.json", import.meta.url));
    if (!response.ok) throw new Error(`Model download returned HTTP ${response.status}.`);
    model = new PriceModel(await response.json());
    buildForm();
    loadExample();
    for (const id of ["reset", "update-estimate", "score-file"]) $(id).disabled = false;
  } catch (error) {
    const message = "Could not load the pricing model. Reload the page to try again.";
    $("estimate").textContent = "—";
    errorAt("form-error", message);
    errorAt("batch-error", message);
    console.error(error);
  }
}
initialize();

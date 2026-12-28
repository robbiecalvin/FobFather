"use strict";
const cfg=window.FOBFATHER_CONFIG||{};
const configured=/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(cfg.url||"") &&
  /^sb_publishable_/.test(cfg.publishableKey||"");
const intakeEnabled=cfg.intakeEnabled===true && !!cfg.turnstileSiteKey;
const form=document.getElementById("appointmentForm");
const dateInput=document.getElementById("date");
const status=document.getElementById("formStatus");
const fallback=document.getElementById("emailFallback");
const note=document.getElementById("ff-form-note");
const button=form.querySelector('button[type="submit"]');
const defaults={1:2000,2:3000,4:6000};
let prices={...defaults},online=false,widget=null,requestId=null;
function vancouverDate(){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Vancouver",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const v=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return v.year+"-"+v.month+"-"+v.day;
}
const money=c=>new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD",minimumFractionDigits:c%100?2:0,maximumFractionDigits:2}).format(c/100);
const labels={1:"One copy",2:"Two copies",4:"Four copies"};
function bundle(n){return labels[n]+" — "+money(prices[n])+" CAD";}
function clearEmail(){
  fallback.hidden=true;
  fallback.removeAttribute("href");
}
function useEmail(){
  online=false;
  button.textContent="Prepare email request";
  note.textContent="Review and send the prepared email in your email app. We’ll confirm the time and price with you.";
}
function renderPricing(){
  document.querySelectorAll("[data-price]").forEach(el=>{el.textContent=money(prices[el.dataset.price]);});
  document.querySelectorAll("[data-unit]").forEach(el=>{const n=Number(el.dataset.unit);el.textContent=money(Math.round(prices[n]/n))+" per copy.";});
  for(const n of [1,2,4]) form.elements.copies.querySelector('option[value="'+n+'"]').textContent=bundle(n);
}
dateInput.min=vancouverDate();
document.getElementById("year").textContent=new Date().getFullYear();
function changed(){requestId=null;clearEmail();status.textContent="";}
document.querySelectorAll("[data-copies]").forEach(link=>link.addEventListener("click",()=>{if(button.disabled)return;form.elements.copies.value=link.dataset.copies;changed();}));
form.addEventListener("input",changed);
["customerName","phone"].forEach(n=>form.elements[n].addEventListener("input",()=>form.elements[n].setCustomValidity("")));
function preparedEmail(data){
  const body=["Appointment request","Name: "+data.name,"Phone: "+data.phone,"Email: "+data.email,
    "Bundle: "+bundle(data.copies),"Appointment type: "+data.visit,"Preferred date: "+data.date,
    "Preferred time: "+data.time+" (America/Vancouver)","Notes: "+(data.message||"None provided"),
    "","I have permission to copy this fob and agree to be contacted.","Appointment requires confirmation."].join("\n");
  fallback.href="mailto:fobfathervancouver@gmail.com?subject="+encodeURIComponent("Appointment request — "+data.name)+"&body="+encodeURIComponent(body);
  fallback.hidden=false;
}
async function initialize(){
  renderPricing();
  if(!configured)return;
  try{
    const r=await fetch(cfg.url+"/rest/v1/ff_web_pricing?id=eq.1&select=one_cents,two_cents,four_cents",{
      headers:{apikey:cfg.publishableKey},cache:"no-store",signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw new Error();
    const [p]=await r.json();
    const next={1:p.one_cents,2:p.two_cents,4:p.four_cents};
    if(!Object.values(next).every(v=>Number.isInteger(v)&&v>=100&&v<=1000000))throw new Error();
    prices=next; renderPricing();
    if(!intakeEnabled) return;
    const script=document.createElement("script");
    script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async=true;
    script.onload=()=>{try{
      widget=window.turnstile.render("#ffCaptcha",{
        sitekey:cfg.turnstileSiteKey,action:"appointment",theme:"dark",size:"flexible",
        "error-callback":()=>{useEmail();
          status.textContent="Verification unavailable. Use email to request your appointment.";return true;}
      });
      online=true;button.textContent="Send appointment request";
      note.textContent="FobFather saves your contact details and request to arrange your appointment. Cloudflare checks for spam. We’ll confirm the time and price with you.";
    }catch{status.textContent="Online verification unavailable. Email requests are still available.";}};
    script.onerror=()=>{status.textContent="Online verification unavailable. Email requests are still available.";};
    document.head.append(script);
  }catch{note.textContent="Live prices unavailable. Please confirm pricing by email before booking.";}
}
form.addEventListener("submit",async event=>{
  event.preventDefault();
  if(button.disabled)return;
  dateInput.min=vancouverDate();
  if(!form.reportValidity())return;
  const d=new FormData(form);
  const data={name:String(d.get("customerName")).trim(),phone:String(d.get("phone")).trim(),email:String(d.get("email")).trim(),
    copies:Number(d.get("copies")),visit:String(d.get("visit")),date:String(d.get("date")),time:String(d.get("time")),
    message:String(d.get("message")).trim(),consent:document.getElementById("consent").checked};
  form.elements.customerName.setCustomValidity(data.name?"":"Please enter your name.");
  form.elements.phone.setCustomValidity(data.phone.replace(/\D/g,"").length>=10?"":"Please enter at least 10 digits.");
  if(!form.reportValidity())return;
  clearEmail();
  if(!online){preparedEmail(data);status.textContent="Your email request is ready. Open the link below and send it.";return;}
  let captcha;
  try{captcha=window.turnstile.getResponse(widget);}
  catch{useEmail();preparedEmail(data);status.textContent="Verification unavailable. Use the prepared email below.";return;}
  if(!captcha){preparedEmail(data);status.textContent="Complete verification and submit again, or send the prepared email below.";return;}
  if(!requestId)requestId=crypto.randomUUID();
  const fields=Array.from(form.querySelectorAll("input:not([type=hidden]),select,textarea")).filter(f=>!f.disabled);
  fields.forEach(f=>{f.disabled=true;});
  button.disabled=true;status.textContent="Sending your request…";
  try{
    const r=await fetch(cfg.url+"/functions/v1/ff-web-intake",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...data,id:requestId,captcha}),signal:AbortSignal.timeout(25000)});
    const result=await r.json();
    if(!r.ok||result.accepted!==true)throw new Error();
    form.reset();requestId=null;clearEmail();
    status.textContent="Request received! FobFather will contact you to confirm.";
  }catch{preparedEmail(data);status.textContent="Delivery not confirmed. Try again, or use the prepared email below.";}
  finally{fields.forEach(f=>{f.disabled=false;});button.disabled=false;
    try{window.turnstile.reset(widget);}catch{useEmail();}}
});
useEmail();
button.disabled=false;
initialize();

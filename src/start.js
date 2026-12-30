import { icon } from './icons.js';
import { example } from './example.js';
import { convexHull } from './geometry.js';

// Use the same local Snoqualmie features and XYZ tile origin as example.js.
// This illustration never reads the active project.
function sampleMap() {
  const demo = example();
  const xy = ([lon, lat]) => [
    Math.round(((lon + 180) / 360 * 32768 - 5296) * 256),
    Math.round(((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * 16384 - 11454) * 256),
  ];
  const tiles = [-1,0,1].flatMap(x => [-1,0].map(y =>
    `<image href="./maps/15-${5296+x}-${11454+y}.jpg" x="${x*256}" y="${y*256}" width="256" height="256"/>`));
  const shapes = demo.layers.filter(l=>l.visible).flatMap(l=>l.features.map(f=>
    `<polygon points="${f.polylines[0].map(xy).join(' ')}" fill="${l.kind==='wetland'?'#19857b':'#68519f'}" fill-opacity=".34" stroke="${l.kind==='wetland'?'#14685c':'#68519f'}" stroke-width="2"/>`));
  const points=demo.features.map(f=>xy(f.points[0]));
  // The example opens with a buffered convex boundary. Approximate it with the hull
  // of circles around the site points. The world is 2^23 units wide at this zoom.
  const lat=demo.features[0].points[0][1]*Math.PI/180;
  const r=demo.buffer*0.3048/(40075016.686*Math.cos(lat)/2**23);
  const ring=points.flatMap(([x,y])=>Array.from({length:8},(_,k)=>({x:x+r*Math.cos(k*Math.PI/4),y:y+r*Math.sin(k*Math.PI/4)})));
  const outline=convexHull(ring).map(({x,y})=>[Math.round(x),Math.round(y)]);
  return `<svg class="sampleMap" viewBox="-230 -206 650 360" role="img" aria-label="Illustrative site points and habitat overlays on USGS Topo">
    ${tiles.join('')}${shapes.join('')}
    <polygon points="${outline.join(' ')}" stroke="#b14519" stroke-width="4" fill="#e5963c" fill-opacity=".14"/>
    ${points.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="7" fill="#143f71" stroke="white" stroke-width="3"/>`).join('')}
  </svg>`;
}

const tasks = [
 ['map','Create map figures','Plot site data once, then make as many figures as you need from it.','map'],
 ['scan','Screen a site','Check for nearby features and overlaps with public or local layers.','screen'],
 ['checklist','Prepare a NEPA review','Choose an assessment, impact statement or categorical exclusion.','nepa'],
 ['layers','Work through SEPA','Organize evidence for Washington’s environmental checklist.','sepa'],
 ['doc','Build a document','Combine maps, screening results and worksheets in a Word draft.','docs'],
 ['edit','Review public comments','Match assignment scans to email records in a separate workspace.','comments'],
];

function taskRow([glyph,title,detail,route]) {
 const content=`${icon(glyph)}<span><strong>${title}</strong><small>${detail}</small></span>`;
 if(route==='comments')return `<a href="./comments/" target="_blank" rel="noopener">${content}${icon('link')}</a>`;
 const target=route==='nepa'?'data-act="nepa"':route==='sepa'?'data-act="path:sepa"':`data-page="${route}"`;
 return `<button ${target}>${content}${icon('right')}</button>`;
}

const preference='review.skipStart';
export function setupStart(root){
 root.innerHTML=`<div class="startInner">
   <div class="startIntro">
     <h1 id="startTitle" tabindex="-1">Environmental review workspace</h1>
     <p>Map a project site, check environmental constraints and prepare NEPA or Washington SEPA review materials.</p>
     <div class="startActions">
       <button class="primary" data-act="new">${icon('plus')}New project</button>
       <button class="outline" data-act="open">${icon('folder')}Open project</button>
       <button class="outline" data-act="site">${icon('upload')}Start from GIS data</button>
     </div>
     <button class="resume" data-act="resume" hidden>${icon('right')}<span></span></button>
   </div>
   <div class="startColumns">
    <section><h2>Start a task</h2><div class="taskList">${tasks.map(taskRow).join('')}</div></section>
    <section><h2>Examples</h2>
     <div class="samplePanel">${sampleMap()}
       <div><h3>Snoqualmie River Restoration</h3>
       <small>King County, Washington · USGS Topo</small>
       <p>Explore a fictional project with site points, screening layers, a started SEPA checklist and a draft memo.</p>
       <button class="outline" data-act="sample">Open example ${icon('right')}</button></div>
     </div>
     <button class="moreExample" data-act="sample:trail">${icon('map')}<span><strong>Kimball Creek Trail Connector</strong><small>A fictional trail corridor reviewed as a NEPA categorical exclusion</small></span>${icon('right')}</button>
    </section>
   </div>
   <div class="startFoot"><span>${icon('shield')}Project data stays in this browser. Save a project file before closing.</span>
    <label class="check"><input type="checkbox">Start on the map next time</label>
   </div>
 </div>`;
 const skip=root.querySelector('input');
 try{skip.checked=localStorage.getItem(preference)==='1';}catch{skip.disabled=true;}
 skip.onchange=()=>{
   try{localStorage.setItem(preference,skip.checked?'1':'0');}
   catch{skip.checked=false;skip.disabled=true;}
 };
 return {
   skip:skip.checked,
   show(name){
     const resume=root.querySelector('.resume');
     resume.hidden=!name;
     resume.querySelector('span').textContent='Return to '+name;
     document.body.classList.add('starting');
     root.hidden=false;
     root.scrollTop=0;
     root.querySelector('h1').focus({preventScroll:true});
   },
   hide(){
     const hadFocus=root.contains(document.activeElement);
     document.body.classList.remove('starting');
     root.hidden=true;
     // Callers update the workspace after hiding home, so move focus once they finish.
     if(hadFocus)queueMicrotask(()=>document.querySelector('nav [aria-pressed="true"]')?.focus());
   }
 };
}

// Contextual help for empty workspaces. Callers show it only while a step is
// unfinished, so it disappears once the project has what the page needs.
// Step text and actions are trusted markup from app.js.
export function guide(title,steps,note=''){
 return `<section class="steps" aria-label="${title}"><h2>${title}</h2><ol>${steps.map(({done,title,text,actions=''},i)=>
   `<li class="${done?'done':''}"><span class="step">${done?icon('check'):i+1}</span>
    <div><strong>${title}${done?'<span class="sr"> (done)</span>':''}</strong><p>${text}</p></div>
    ${done?'':`<div class="stepActions">${actions}</div>`}</li>`).join('')}</ol>${note?`<p class="fine">${note}</p>`:''}</section>`;
}

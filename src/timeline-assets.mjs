/** Thin candidates by displayed pixel position. No decoded images or generated fillers. */
export function timelineAssets(assets,sourceId,left,span,width,thumbnailWidth=76){
 if(!(span>0&&width>0))return [];
 let end=-Infinity;
 return assets.filter(a=>a.sourceId===sourceId&&!a.hidden&&a.time>=left&&a.time<left+span&&a.thumbUrl)
 .sort((a,b)=>a.time-b.time||a.index-b.index).flatMap(a=>{
   const x=(a.time-left)*width/span;
   if(x<end)return [];
   end=x+thumbnailWidth+4;
   return [{asset:a,x,width:Math.min(thumbnailWidth,width-x)}];
 });
}

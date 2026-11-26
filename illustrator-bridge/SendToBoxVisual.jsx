#target illustrator
(function(){
 function quote(s){return '"'+String(s).replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/\r/g,'\\r').replace(/\n/g,'\\n').replace(/\t/g,'\\t')+'"';}
 function encode(x){if(x===null||typeof x==='undefined')return 'null';if(typeof x==='string')return quote(x);if(typeof x==='number'||typeof x==='boolean')return String(x);var a=[],k;if(x instanceof Array){for(k=0;k<x.length;k++)a.push(encode(x[k]));return '['+a.join(',')+']';}for(k in x)if(x.hasOwnProperty(k))a.push(quote(k)+':'+encode(x[k]));return '{'+a.join(',')+'}';}
 if(!app.documents.length){alert('请先打开刀模文档');return;}
 var doc=app.activeDocument,box=doc.artboards[doc.artboards.getActiveArtboardIndex()].artboardRect,unit=25.4/72,paths=[],ignored=0,seen=[];
 function pt(v){return [(v[0]-box[0])*unit,(box[1]-v[1])*unit];}
 function allowed(o){var p=o;while(p&&p.typename!=='Document'){if(p.hidden||p.locked||p.visible===false)return false;p=p.parent;}return true;}
 function metadata(o){
  var out={name:'',layer:'',stroke:'unknown'};
  try{out.name=o.name?String(o.name):'';}catch(e){}
  try{var layer=o.layer;out.layer=layer&&layer.name?String(layer.name):'';}catch(e){}
  // Cache the host Color object: repeated PathItem.strokeColor getter access
  // in one expression fails on Illustrator RGB/CMYK proxy objects.
  try{
   if(!o.stroked){out.stroke='none';return out;}
   var color=o.strokeColor;
   if(!color)return out;
   var type=color.typename?String(color.typename):'unknown';
   out.stroke=type;
   if(type==='RGBColor')out.stroke='RGB('+color.red+','+color.green+','+color.blue+')';
   else if(type==='CMYKColor')out.stroke='CMYK('+color.cyan+','+color.magenta+','+color.yellow+','+color.black+')';
   else if(type==='GrayColor')out.stroke='Gray('+color.gray+')';
   else if(type==='SpotColor'){var spot=color.spot;out.stroke=spot&&spot.name?'Spot:'+String(spot.name):'SpotColor';}
  }catch(e){out.stroke='unknown';}
  return out;
 }
 function walk(o,selected){if(!allowed(o)){ignored++;return;}if(o.typename==='GroupItem'){if(o.clipped){ignored++;return;}for(var i=0;i<o.pageItems.length;i++)walk(o.pageItems[i],selected);return;}if(o.typename==='CompoundPathItem'){for(var j=0;j<o.pathItems.length;j++)walk(o.pathItems[j],selected);return;}if(o.typename!=='PathItem'||o.guides||o.clipping){ignored++;return;}for(var z=0;z<seen.length;z++)if(seen[z]===o)return;seen.push(o);
  var b=o.geometricBounds;if(!selected&&(b[2]<box[0]||b[0]>box[2]||b[1]<box[3]||b[3]>box[1]))return;
  if(o.pathPoints.length<2)return;var nodes=[];for(var k=0;k<o.pathPoints.length;k++){var n=o.pathPoints[k];nodes.push({point:pt(n.anchor),'in':pt(n.leftDirection),out:pt(n.rightDirection)});}var meta=metadata(o);paths.push({id:'path'+paths.length,closed:o.closed,name:meta.name,layer:meta.layer,stroke:meta.stroke,nodes:nodes});}
 var selection=doc.selection;if(selection&&selection.length){for(var i=0;i<selection.length;i++)walk(selection[i],true);}else{for(var k=0;k<doc.pageItems.length;k++)if(doc.pageItems[k].parent.typename==='Layer')walk(doc.pageItems[k],false);}
 if(!paths.length){alert('没有可发送的路径，请选择完整刀模');return;}
 var dir=new Folder($.getenv('LOCALAPPDATA')+'/BoxVisual/IllustratorBridge');dir.create();var inbox=new Folder(dir.fsName+'/inbox');inbox.create();
 var id='ai-'+new Date().getTime()+'-'+Math.floor(Math.random()*1000000),file=new File(inbox.fsName+'/'+id+'.tmp');file.encoding='UTF-8';if(!file.open('w')){alert('无法写入本机联动目录');return;}file.write(encode({protocol:1,id:id,document:doc.name,ignored:ignored,paths:paths}));file.close();if(!file.rename(id+'.json')){alert('发送失败，请重试');return;}
 if(arguments[0]==='no-launch')return id;
 var config=new File(dir.fsName+'/boxvisual-path.txt');config.encoding='UTF-8';if(config.exists&&config.open('r')){var exe=config.read();config.close();var appFile=new File(exe);if(appFile.exists)appFile.execute();else alert('已发送，请启动 BoxVisual 并重新配置联动路径');}else alert('已发送，请启动 BoxVisual，点击配置 Illustrator 联动');
}).apply(null,arguments);

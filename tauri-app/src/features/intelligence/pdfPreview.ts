/** Inert fragment first, then a scriptless, network-restricted preview document. */
export function pdfPreviewDocument(html:string):string{
 const policy="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"
 let body=''
 if(typeof document==='undefined')body='<pre>'+html.replace(/[&<>]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[char]!))+'</pre>'
 else{
  const template=document.createElement('template');template.innerHTML=html
  const blocked=new Set(['script','iframe','object','embed','form','input','button','textarea','select','base','meta','link','audio','video','source','track','portal','applet'])
  for(const element of template.content.querySelectorAll('*')){
   if(blocked.has(element.localName.toLowerCase())){element.remove();continue}
   for(const attribute of [...element.attributes]){
    const name=attribute.name.toLowerCase()
    if(name.startsWith('on')||['srcdoc','href','xlink:href','action','formaction','target','ping','srcset','imagesrcset','background','poster','data','codebase','archive','manifest'].includes(name))element.removeAttribute(attribute.name)
    if(name==='src'&&!(element.localName.toLowerCase()==='img'&&/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(attribute.value)))element.removeAttribute(attribute.name)
   }
  }
  body=template.innerHTML
 }
 return '<!doctype html><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+body
}

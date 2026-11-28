interface DOMResult{window:{document:Document}}
declare const converter:{convert(text:string,options?:{parseDOM?:(html:string)=>DOMResult}):DOMResult}
export = converter

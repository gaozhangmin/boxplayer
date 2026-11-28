export class ReaderCfi {
  constructor(cfi:string,options?:{flattenRange?:boolean;stricter?:boolean})
  static generate(node:Node,offset?:number,options?:unknown):string
  static compare(a:ReaderCfi,b:ReaderCfi):number
  resolve(doc:Document,options?:unknown):{node?:Node;offset?:number}
}

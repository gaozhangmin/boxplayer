/** Load only the selected local font ranges; late responses cannot repaint a newer selection. */
export class LyricFontLoader {
  private key = ''
  private generation = 0
  private disposed = false
  constructor(private fonts: Pick<FontFaceSet,'load'|'check'> | undefined,private onReady:()=>void){}
  request(font:string,text:string){
    if(this.disposed||!this.fonts)return
    const sample=text.slice(0,4096)||' '
    const key=JSON.stringify([font,sample])
    if(key===this.key)return
    this.key=key;const generation=++this.generation
    try{
      if(this.fonts.check(font,sample))return
      void this.fonts.load(font,sample).then(faces=>{
        if(!this.disposed&&generation===this.generation&&faces.length)this.onReady()
      }).catch(()=>{}) // Preserve the selected fallback stack if a local face cannot decode.
    }catch{} // A missing/unsupported Font Loading API must not stop owned music playback.
  }
  dispose(){this.disposed=true;this.generation++;this.key=''}
}

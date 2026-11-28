import {expect,it} from 'bun:test'
import {createGateway,generateText,streamText,embed} from 'ai'
import {createBoxPlayerModel} from '../resources'
import {installNativeRuntime} from '../nativeRuntime'
import {nativeStorage} from '../nativeStorage'
import {unbindBoxPlayerRuntime} from '../runtimeBindings'
const usage={inputTokens:{total:2,noCache:2,cacheRead:0,cacheWrite:0},outputTokens:{total:1,text:1,reasoning:0}}
const config={model:{providerName:'ai-gateway',baseURL:'https://boxplayer-ai.local/v1',apiKey:'native-gateway',modelId:'fixture/model'},boxplayerApiBaseURL:'https://fixture.invalid'}
it('runs the original Gateway SDK generate, stream and embedding through native V3 transport',async()=>{
 const calls:{method:string;args:any}[]=[]
 const restore=installNativeRuntime(async(method,args)=>{
  calls.push({method,args});if(method!=='modelHttp')throw Error('Unexpected port')
  if(typeof args.url!=='string'||!args.headers||typeof args.headers!=='object')throw Error('Invalid model transport')
  const headers=args.headers as Record<string,string>
  if(args.url.endsWith('embedding-model'))return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({embeddings:[[0.1,0.2]],usage:{tokens:2}})}
  if(headers['ai-language-model-streaming']==='true'){
   const parts=[{type:'stream-start',warnings:[]},{type:'text-start',id:'text'},{type:'text-delta',id:'text',delta:'Stream fixture'},{type:'text-end',id:'text'},{type:'finish',finishReason:{unified:'stop',raw:'stop'},usage}]
   return {status:200,headers:{'content-type':'text/event-stream'},body:parts.map(part=>'data: '+JSON.stringify(part)+'\n\n').join('')+'data: [DONE]\n\n'}
  }
  return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({content:[{type:'text',text:'Generate fixture'}],finishReason:{unified:'stop',raw:'stop'},usage,warnings:[]})}
 },nativeStorage)
 try{
  const model=createBoxPlayerModel(config);const generated=await generateText({model,prompt:'Fixture question',maxRetries:0});expect(generated.text).toBe('Generate fixture')
  const stream=streamText({model,prompt:'Fixture stream',maxRetries:0});expect(await stream.text).toBe('Stream fixture')
  const gateway=createGateway({baseURL:'https://boxplayer-ai.local/gateway/v3/ai',apiKey:'native-gateway'});const embedded=await embed({model:gateway.embedding('fixture/embedding'),value:'Fixture text',maxRetries:0});expect(embedded.embedding).toEqual([0.1,0.2])
  const managed=createBoxPlayerModel({...config,model:{...config.model,providerName:'cc-switch:fixture',apiFormat:'vercel_gateway'} as typeof config.model});expect((await generateText({model:managed,prompt:'Managed question',maxRetries:0})).text).toBe('Generate fixture')
  expect(calls).toHaveLength(4);expect(calls[0].args.url).toBe('https://boxplayer-ai.local/gateway/v3/ai/language-model');expect(calls[0].args.headers['ai-language-model-id']).toBe('fixture/model');expect(calls[0].args.headers['ai-gateway-protocol-version']).toBe('0.0.1');expect(calls[0].args.headers.authorization).toBe('Bearer native-gateway')
  const body=JSON.parse(calls[0].args.body);expect(body.prompt[0].content[0].text).toBe('Fixture question');expect(body.messages).toBeUndefined();expect(calls[2].args.headers['ai-model-id']).toBe('fixture/embedding')
 }finally{restore();unbindBoxPlayerRuntime()}
})

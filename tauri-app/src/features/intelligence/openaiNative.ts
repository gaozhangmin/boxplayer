import {OpenAI as Original} from 'openai/client'
import {intelligenceFetch} from './streamFetch'
/** Scoped adapter for pi-ai's OpenAI client, without replacing global fetch. */
export default class OpenAI extends Original{
 constructor(options:ConstructorParameters<typeof Original>[0]){super({...options,fetch:intelligenceFetch})}
}

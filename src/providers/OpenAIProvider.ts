import * as vscode from 'vscode';
import { AIProvider, GenerateOptions } from './AIProvider';
import { apiError, buildSystemPrompt, buildUserPrompt, parseChatResponse, ChatCompletionData } from './chatUtils';
const OPENAI_API_URL='https://api.openai.com/v1/chat/completions';
const SECRET_KEY='commitloom.openai.apiKey';
export interface OpenAIModelOption { id:string; label:string; detail?:string; }
export const OPENAI_MODELS: OpenAIModelOption[] = [
  {id:'gpt-4o-mini', label:'GPT-4o mini', detail:'Cheap, fast (recommended)'},
  {id:'gpt-4o', label:'GPT-4o', detail:'Reliable all-rounder'},
  {id:'gpt-4.1-mini', label:'GPT-4.1 mini', detail:'New mini'},
  {id:'o3-mini', label:'o3-mini', detail:'Reasoning'},
];
const DEFAULT_MODEL=OPENAI_MODELS[0].id;
export class OpenAIProvider implements AIProvider {
  readonly id='openai'; readonly displayName='OpenAI';
  constructor(private readonly context: vscode.ExtensionContext){}
  async isConfigured(){ const k=await this.context.secrets.get(SECRET_KEY); return !!k?.trim(); }
  async configure(context: vscode.ExtensionContext){
    const {getSettings, updateSetting}=await import('../config/Settings');
    const existing=await context.secrets.get(SECRET_KEY);
    const key=await vscode.window.showInputBox({title:'CommitLoom: OpenAI API Key', prompt:'Get key at https://platform.openai.com/api-keys (stored in SecretStorage)', password:true, ignoreFocusOut:true, value: existing??''});
    if(key===undefined) return; if(!key.trim()){ void vscode.window.showWarningMessage('CommitLoom: empty key — OpenAI not configured.'); return; }
    await context.secrets.store(SECRET_KEY, key.trim());
    const current=getSettings().model || DEFAULT_MODEL;
    const picks=[...OPENAI_MODELS.map(m=>({label:`${m.id===current?'$(check) ':''}${m.label}${m.id===DEFAULT_MODEL?' $(star) Recommended':''}`, description:m.detail, detail:m.id, modelId:m.id})), {label:'$(edit) Custom model ID…', description:'Enter any OpenAI model ID', isCustom:true}];
    const picked=await vscode.window.showQuickPick(picks as any,{title:'CommitLoom: OpenAI Model', placeHolder:current, ignoreFocusOut:true});
    if(!picked) return; let next:string|undefined;
    if((picked as any).isCustom){ const input=await vscode.window.showInputBox({title:'CommitLoom: Custom OpenAI Model', prompt:'Enter OpenAI model ID', value:current, ignoreFocusOut:true}); if(input===undefined) return; next=input.trim(); if(!next){void vscode.window.showWarningMessage('CommitLoom: empty model — keeping current.'); return;}} else next=(picked as any).modelId;
    if(next && next!==current) await updateSetting('model', next);
    void vscode.window.showInformationMessage(`CommitLoom: OpenAI configured (${next??current}).`);
  }
  async generateCommitMessage(diff:string, options: GenerateOptions){
    const apiKey=(await this.context.secrets.get(SECRET_KEY))?.trim();
    if(!apiKey) throw apiError('OpenAI API key is not set. Run "CommitLoom: Configure Provider" to set it.', 'NOT_CONFIGURED');
    const model=options.model?.trim() || DEFAULT_MODEL;
    const system=buildSystemPrompt(options.commitStyle, options.customInstructions);
    const user=buildUserPrompt(options.changedFiles, diff, options.commitStyle, options.customInstructions);
    const controller=new AbortController(); const timeoutMs=60_000; const timeout=setTimeout(()=>controller.abort(), timeoutMs);
    try{
      const res=await fetch(OPENAI_API_URL,{method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json', Authorization:`Bearer ${apiKey}`}, body:JSON.stringify({model, messages:[{role:'system', content:system},{role:'user', content:user}], temperature:0.3, max_tokens: options.maxTokens ?? 1000, stream:false}), signal:controller.signal});
      if(res.status===401) throw apiError('Invalid OpenAI API key (401). Check via "CommitLoom: Configure Provider".','UNAUTHORIZED');
      if(res.status===429) throw apiError('OpenAI rate limit exceeded (429). Wait and retry.','RATE_LIMITED');
      if(res.status===404) throw apiError(`OpenAI model "${model}" unavailable (404). Choose via "CommitLoom: Configure Provider".`,'MODEL_UNAVAILABLE');
      if(!res.ok) throw apiError(`OpenAI API request failed (${res.status}): ${(await res.text()).slice(0,300)}`,'API_ERROR');
      const data=await res.json() as ChatCompletionData;
      if(data.choices?.[0]?.finish_reason==='length') throw apiError(`OpenAI model "${model}" reached output limit. Retry or choose another model.`,'OUTPUT_LIMIT');
      return parseChatResponse(data, options.commitStyle, model);
    }catch(e){ if(e instanceof Error && e.name==='AbortError') throw apiError('OpenAI request timed out after 60s. Retry or choose a faster model.','TIMEOUT'); throw e; } finally{ clearTimeout(timeout); }
  }
  static defaultModel(){ return DEFAULT_MODEL; }
}

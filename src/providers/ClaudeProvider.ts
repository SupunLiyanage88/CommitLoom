import * as vscode from 'vscode';
import { AIProvider, GenerateOptions } from './AIProvider';
import { apiError, buildSystemPrompt, buildUserPrompt, parseChatResponse } from './chatUtils';
const CLAUDE_API_URL='https://api.anthropic.com/v1/messages';
const SECRET_KEY='commitloom.claude.apiKey';
export interface ClaudeModelOption { id:string; label:string; detail?:string; }
export const CLAUDE_MODELS: ClaudeModelOption[] = [
  {id:'claude-sonnet-4-20250514', label:'Claude Sonnet 4', detail:'Balanced (recommended)'},
  {id:'claude-3-5-sonnet-20241022', label:'Claude 3.5 Sonnet', detail:'Strong reasoning'},
  {id:'claude-3-5-haiku-20241022', label:'Claude 3.5 Haiku', detail:'Fast, cheap'},
  {id:'claude-opus-4-20250514', label:'Claude Opus 4', detail:'Most capable'},
];
const DEFAULT_MODEL=CLAUDE_MODELS[0].id;
export class ClaudeProvider implements AIProvider {
  readonly id='claude'; readonly displayName='Claude';
  constructor(private readonly context: vscode.ExtensionContext){}
  async isConfigured(){ const k=await this.context.secrets.get(SECRET_KEY); return !!k?.trim(); }
  async configure(context: vscode.ExtensionContext){
    const {getSettings, updateSetting}=await import('../config/Settings');
    const existing=await context.secrets.get(SECRET_KEY);
    const key=await vscode.window.showInputBox({title:'CommitLoom: Claude API Key', prompt:'Get key at https://console.anthropic.com/settings/keys (stored in SecretStorage)', password:true, ignoreFocusOut:true, value: existing??''});
    if(key===undefined) return; if(!key.trim()){ void vscode.window.showWarningMessage('CommitLoom: empty key — Claude not configured.'); return; }
    await context.secrets.store(SECRET_KEY, key.trim());
    const current=getSettings().model || DEFAULT_MODEL;
    const picks=[...CLAUDE_MODELS.map(m=>({label:`${m.id===current?'$(check) ':''}${m.label}${m.id===DEFAULT_MODEL?' $(star) Recommended':''}`, description:m.detail, detail:m.id, modelId:m.id})), {label:'$(edit) Custom model ID…', description:'Enter any Claude model ID', isCustom:true}];
    const picked=await vscode.window.showQuickPick(picks as any,{title:'CommitLoom: Claude Model', placeHolder:current, ignoreFocusOut:true});
    if(!picked) return; let next:string|undefined;
    if((picked as any).isCustom){ const input=await vscode.window.showInputBox({title:'CommitLoom: Custom Claude Model', prompt:'Enter Claude model ID', value:current, ignoreFocusOut:true}); if(input===undefined) return; next=input.trim(); if(!next){void vscode.window.showWarningMessage('CommitLoom: empty model — keeping current.'); return;}} else next=(picked as any).modelId;
    if(next && next!==current) await updateSetting('model', next);
    void vscode.window.showInformationMessage(`CommitLoom: Claude configured (${next??current}).`);
  }
  async generateCommitMessage(diff:string, options: GenerateOptions){
    const apiKey=(await this.context.secrets.get(SECRET_KEY))?.trim();
    if(!apiKey) throw apiError('Claude API key is not set. Run "CommitLoom: Configure Provider" to set it.', 'NOT_CONFIGURED');
    const model=options.model?.trim() || DEFAULT_MODEL;
    const system=buildSystemPrompt(options.commitStyle, options.customInstructions);
    const user=buildUserPrompt(options.changedFiles, diff, options.commitStyle, options.customInstructions);
    const controller=new AbortController(); const timeoutMs=60_000; const timeout=setTimeout(()=>controller.abort(), timeoutMs);
    try{
      const res=await fetch(CLAUDE_API_URL,{method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json', 'x-api-key': apiKey, 'anthropic-version':'2023-06-01'}, body:JSON.stringify({model, system, messages:[{role:'user', content:user}], max_tokens: options.maxTokens ?? 1000, stream:false}), signal:controller.signal});
      if(res.status===401||res.status===403) throw apiError('Invalid Claude API key. Check via "CommitLoom: Configure Provider".','UNAUTHORIZED');
      if(res.status===429) throw apiError('Claude rate limit exceeded. Wait and retry.','RATE_LIMITED');
      if(res.status===404) throw apiError(`Claude model "${model}" unavailable. Choose via "CommitLoom: Configure Provider".`,'MODEL_UNAVAILABLE');
      if(!res.ok) throw apiError(`Claude API request failed (${res.status}): ${(await res.text()).slice(0,300)}`,'API_ERROR');
      const data=await res.json() as { content?: Array<{type:string; text?:string}>; stop_reason?: string; error?: {message?:string} };
      if(data.error) throw apiError(`Claude: ${data.error.message??'API request failed'}`,'API_ERROR');
      if(data.stop_reason==='max_tokens') throw apiError(`Claude model "${model}" reached output limit. Retry or choose another model.`,'OUTPUT_LIMIT');
      const text=(data.content ?? []).filter(p=>p.type==='text').map(p=>p.text??'').join('\n');
      return parseChatResponse({choices:[{message:{content:text}}]} as any, options.commitStyle, model);
    }catch(e){ if(e instanceof Error && e.name==='AbortError') throw apiError('Claude request timed out after 60s. Retry or choose a faster model.','TIMEOUT'); throw e; } finally{ clearTimeout(timeout); }
  }
  static defaultModel(){ return DEFAULT_MODEL; }
}

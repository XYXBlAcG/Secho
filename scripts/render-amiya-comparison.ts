import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { EvalLedger } from "./eval-usage-budget.ts";

const directory = resolve("docs/eval/amiya-search-vision");
interface RecordData {
  limits: { calls: number; tokens: number };
  ledger: EvalLedger;
  images: Array<{ file: string; expected: string; sha256: string }>;
  sessions: Array<{
    label: string;
    inputs: string[][];
    messages: Array<{
      senderType: string;
      content: string;
      attachments?: Array<{ sha256: string }>;
      sources?: Array<{ title: string; url: string }>;
    }>;
    snapshots: Array<{ trace: unknown[] }>;
    error?: string;
  }>;
  wire: Array<{ request: { messages?: Array<{ content?: unknown }> } }>;
}
const data = JSON.parse(await readFile(resolve(directory, "results.json"), "utf8")) as RecordData;
await mkdir(resolve(directory, "model-images"), { recursive: true });
for (const call of data.wire)
  for (const message of call.request.messages ?? []) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content as Array<{ type?: string; image_url?: { url?: string } }>) {
      const match = part.image_url?.url?.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/s);
      if (!match) continue;
      const bytes = Buffer.from(match[2]!, "base64");
      const sha = createHash("sha256").update(bytes).digest("hex");
      await writeFile(resolve(directory, "model-images", `${sha}.${match[1]}`), bytes);
    }
  }
const charged = data.ledger.calls.reduce(
  (total, call) => total + (call.usage?.totalTokens ?? call.reservedTokens),
  0,
);
const payload = JSON.stringify({ sessions: data.sessions, images: data.images }).replaceAll(
  "<",
  "\\u003c",
);
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>阿米娅 · 对话版本对照</title><style>
body{margin:0;background:#f5f3ee;color:#292924;font:15px/1.7 system-ui,sans-serif}header,main{padding:24px 4vw}header{position:sticky;top:0;background:#f5f3eeee;backdrop-filter:blur(12px);z-index:1}h1{font-size:24px;margin:0}a{color:#35654d}select{padding:7px 12px;background:white;border:0;border-radius:8px}small{color:#727268}.grid{display:grid;grid-template-columns:repeat(4,minmax(270px,1fr));gap:16px;overflow:auto}.version{background:#fffdf9;border-radius:14px;padding:18px;min-width:0}h2{font-size:17px;margin:0 0 16px}.message{white-space:pre-wrap;margin:8px 0 22px;overflow-wrap:anywhere}.user{color:#6b6d75}.character{color:#203d2e}.message img{max-width:100%;max-height:180px;border-radius:8px;display:block}details{font-size:12px;color:#62665e;margin:12px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere}button{padding:6px 12px;border:0;border-radius:8px;background:#dfebdf;cursor:pointer}.regression{margin-top:28px}.meta{margin:6px 0 12px;font-size:13px;color:#696a62}
</style><header><h1>阿米娅 · 对话版本对照</h1><div class="meta">OpenCode Go · deepseek-v4.1-flash · ${data.ledger.calls.length}/${data.limits.calls} 次 · ${charged.toLocaleString()} / ${data.limits.tokens.toLocaleString()} token · 当前采用 v2</div><select id="scenario" aria-label="选择场景"></select> <a href="results.json">全部原始记录</a> · <a href="review.md">人工检查说明</a></header><main><div id="grid" class="grid"></div><section class="regression"><h2>已有角色回归样本</h2><div id="regression"></div></section></main><script type="application/json" id="data">${payload}</script><script>
const data=JSON.parse(document.getElementById('data').textContent);const names={talulah:'塔露拉当前身份',official:'官方公告与旧剧情',rest:'疲惫与音乐',violin:'小提琴',disagree:'分歧与道歉',private:'心事与留白',vision:'换图与追问'};const select=document.getElementById('scenario');for(const [value,name]of Object.entries(names)){const option=document.createElement('option');option.value=value;option.textContent=name;select.append(option)}
function element(tag,text,className){const node=document.createElement(tag);node.textContent=text??'';if(className)node.className=className;return node}
function drawSession(parent,session){if(!session){parent.append(element('small','此版本未运行该场景'));return}if(session.error)parent.append(element('p',session.error));for(const message of session.messages){parent.append(element('small',message.senderType==='user'?(session.label.includes('anna')?'温水':session.label.includes('hitagi')?'阿良良木':'博士'):message.senderType==='character'?(session.label.includes('anna')?'八奈见杏菜':session.label.includes('hitagi')?'战场原黑仪':'阿米娅'):'系统'));const node=element('div',message.content,'message '+message.senderType);for(const image of message.attachments??[]){const img=document.createElement('img');img.src='model-images/'+image.sha256+'.png';img.alt='模型实际收到的图片';node.prepend(img)}parent.append(node);for(const source of message.sources??[]){const link=element('a',source.title);link.href=source.url;link.target='_blank';link.rel='noreferrer';parent.append(link,document.createElement('br'))}}const trace=element('details');trace.append(element('summary','模型步骤与检索原文'));for(const snapshot of session.snapshots??[])trace.append(element('pre',JSON.stringify(snapshot.trace,null,2)));parent.append(trace)}
function render(){const grid=document.getElementById('grid');grid.replaceChildren();for(const version of ['v1','v2','v3','v4']){const column=element('article',null,'version');column.append(element('h2',version+(version==='v2'?' · 当前采用':'')));drawSession(column,data.sessions.find(item=>item.label===version+'/'+select.value));grid.append(column)}}select.addEventListener('change',render);render();for(const session of data.sessions.filter(item=>item.label.startsWith('regression-'))){const item=element('article',null,'version');item.append(element('h2',session.label.includes('anna')?'八奈见杏菜':'战场原黑仪'));drawSession(item,{...session,messages:session.messages.map(message=>({...message,senderType:message.senderType}))});document.getElementById('regression').append(item)}
</script></html>`;
await writeFile(resolve(directory, "comparison.html"), html);
console.log(
  JSON.stringify({
    calls: data.ledger.calls.length,
    tokens: charged,
    failures: data.ledger.calls.filter((call) => call.status === "failed").length,
    sessions: data.sessions.length,
  }),
);

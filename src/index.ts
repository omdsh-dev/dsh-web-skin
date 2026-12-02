/**
 * dsh-web-skin host entry（Host 侧）。
 * ⚠️ 本文件（lib/index.js）由 tsc + tools/build.mjs 生成，请勿手改；
 * 源码在 src/index.ts，改色去 palettes/*.mjs，然后 npm run build。
 *
 * 皮肤本体在客户端（lib/client.js）。Host 侧负责"首帧不闪"，且只在真实皮肤
 * 激活时生效：
 *   ① script 行（head、解析阻塞）：读 localStorage 里的皮肤选择；只有在皮肤表里
 *      存在（真实皮肤、非 native）且皮肤中心未激活时，才给 html 加
 *      data-dsh-web-skin 并写画布色变量；否则摘掉标记、不写任何变量；
 *   ② style 行：与官方 ui-theme 引导样式同结构的规则，全部以
 *      html[data-dsh-web-skin] 为前缀，颜色引用上面的变量。原生 / 让位时
 *      标记不存在，本行整体不生效，不会用 minimal 兜底色污染官方主题。
 */
export const name = 'dsh-web-skin'

/** 首帧画布色表（皮肤 id → [浅色, 深色]）；占位符由 tools/build.mjs 注入 palettes/*.mjs 数据。 */
type BootTable = Record<string, [string, string]>

/** webserver/index-inject 注入表行（本插件只写 script / style 两种）。 */
type IndexInjectRow =
	| { kind: 'script'; placement: 'head' | 'body'; text: string }
	| { kind: 'style'; text: string }

/** Host 侧最小上下文：仅官方 dsh-host-webserver 提供的 webserver/index-inject 事件。 */
interface SkinHostContext {
	on(event: 'webserver/index-inject', listener: (table: IndexInjectRow[]) => void): void
}

const BOOT_SKINS = "@dsh-web-skin/inject:BOOT_SKINS" as unknown as BootTable
const STORAGE_KEY = "dsh-web-skin:skin"
const BOOT_SCRIPT = "(function(){try{var table=" + JSON.stringify(BOOT_SKINS) + ";var root=document.documentElement;var id=localStorage.getItem(" + JSON.stringify(STORAGE_KEY) + ");var bg=id&&Object.prototype.hasOwnProperty.call(table,id)?table[id]:null;if(!bg||root.hasAttribute('data-dsh-skin')||root.hasAttribute('data-dsh-custom-theme')){root.removeAttribute('data-dsh-web-skin');return;}root.setAttribute('data-dsh-web-skin',id);root.style.setProperty('--dsws-boot-l',bg[0]);root.style.setProperty('--dsws-boot-d',bg[1]);}catch(e){}})();"
const BOOT_CSS = "@dsh-web-skin/inject:BOOT_CSS"

export function apply(ctx: SkinHostContext) {
	ctx.on('webserver/index-inject', (table) => {
		table.push({ kind: 'script', placement: 'head', text: BOOT_SCRIPT })
		table.push({ kind: 'style', text: BOOT_CSS })
	})
}

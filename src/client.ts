// dsh-web-skin client bundle —— 六合一皮肤包 + 原生选项 + 皮肤中心让位。
// ⚠️ 本文件（lib/client.js）由 tsc + tools/build.mjs 生成，请勿手改；源码在
// src/client.ts，改色去 palettes/*.mjs，然后 npm run build。
//
// 机制：
//   · 调色板经 ctx.theme.overrideTokens(PLUGIN_ID, tokens) 叠加到官方主题上，
//     换肤 = 同一 source 再覆盖一次（主题服务保证旧层被替换），停用插件即还原；
//   · 「原生」（"native"）是默认选项：不写任何 token、不注入样式层，只持久化；
//   · 皮肤中心（@linxin666/dsh-client-ui-skin-center）激活时（html 上有
//     data-dsh-skin 或 data-dsh-custom-theme），本插件主动让位：释放调色板、
//     移除样式层、摘掉首帧标记；两个属性都消失后按当前选择恢复；
//   · 皮肤选择持久化在 localStorage（dsh-web-skin:skin），首帧引导由 Host 侧
//     lib/index.js 注入的启动脚本读取同一 key，仅对真实皮肤生效。

/** ModuleLoader 的 CommonJS 风格 require：本包只用 react 与 dsh-client-store。 */
type ModuleRequire = {
	(id: "react"): typeof import("react");
	(id: "@deepseek-ai/dsh-client-store"): typeof import("@deepseek-ai/dsh-client-store");
};

/** 一个 ModuleLoader 模块定义（id + CommonJS 风格 factory）。 */
interface ModuleLoaderDefinition {
	id: string;
	factory: (require: ModuleRequire) => unknown;
}

interface Window {
	__ModuleLoader__: {
		load(definition: ModuleLoaderDefinition): void;
	};
}

/** 客户端拿到的皮肤数据（调色板的客户端子集：不含 name/brandTextDark）。 */
interface ClientSkin {
	id: string;
	swatch: [string, string];
	selection: { light: string; dark: string };
	tokens: import("../palettes/index.js").SkinTokens;
}

/** 换肤 store 的状态形状。 */
interface SkinState {
	current: string;
}

/** 换肤 store 的 baked 动作面（框架把 draft 绑掉之后交给 inject 的形状）。 */
interface SkinActions {
	select(id: string): void;
}

/** 换肤行组件的 props：框架注入的 useStore / t，加上 inject 出来的 selectSkin。 */
interface SkinRowProps {
	useStore: <S>(sel: (state: SkinState) => S) => S;
	t: (key: string) => string;
	selectSkin: (id: string) => void;
}

/** 皮肤名词典（zh/en 两份，键为 skin.*）。 */
type SkinDict = Record<"zh" | "en", Record<string, string>>;

/** 客户端上下文的最小面：effect + locale/theme/slots 三个注入服务。 */
interface SkinClientContext {
	effect(fn: () => void | (() => void), label: string): () => void;
	locale: {
		register(ns: string, dict: SkinDict): () => void;
	};
	theme: {
		overrideTokens(source: string, tokens: import("../palettes/index.js").SkinTokens): () => void;
	};
	slots: {
		inject(name: string, callback: () => unknown): unknown;
		register(definition: {
			name: string;
			id: string;
			order: number;
			store: unknown;
			locale: string;
			inject: (actions: SkinActions) => { selectSkin: (id: string) => void };
		}, component: unknown): unknown;
	};
}

window.__ModuleLoader__.load({ id: "dsh-web-skin", factory: (require) => {

	var module = { exports: {} as Record<string, unknown> };
	var exports = module.exports;
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

	const React = require("react");
	const { defineStore } = require("@deepseek-ai/dsh-client-store");

	const PLUGIN_ID = "dsh-web-skin";
	const STORAGE_KEY = "dsh-web-skin:skin";
	const NATIVE = "native";
	const NS = "dsh-web-skin";
	const inject = ["slots", "locale", "theme"];

	/** 皮肤中心激活时写在 html 上的标记属性；任一存在即让位。 */
	const SKIN_CENTER_ATTRS = ["data-dsh-skin", "data-dsh-custom-theme"];

	/** 首帧标记属性：只有真实皮肤激活时才写在 html 上（见 Host 的 BOOT_CSS）。 */
	const BOOT_ATTR = "data-dsh-web-skin";

	/** 样式层总开关。false = 只剩纯调色板（选区/过渡/光标色不装）。 */
	const ENABLE_CSS_LAYER = true;

	const SKIN_ORDER = "@dsh-web-skin/inject:SKIN_ORDER" as unknown as string[];
	const SKINS = "@dsh-web-skin/inject:SKINS" as unknown as Record<string, ClientSkin>;
	const DICT = "@dsh-web-skin/inject:DICT" as unknown as SkinDict;

	/** 皮肤中心当前是否处于激活状态（由它写在 html 上的属性判定）。 */
	function isSkinCenterActive() {
		if (typeof document === "undefined") return false;
		const root = document.documentElement;
		if (!root) return false;
		for (let i = 0; i < SKIN_CENTER_ATTRS.length; i++) {
			if (root.hasAttribute(SKIN_CENTER_ATTRS[i])) return true;
		}
		return false;
	}

	function readSkin() {
		try {
			const v = localStorage.getItem(STORAGE_KEY) as string;
			return v === NATIVE || SKINS[v] ? v : NATIVE;
		} catch (e) {
			return NATIVE;
		}
	}
	function persistSkin(id: string) {
		try { localStorage.setItem(STORAGE_KEY, id); } catch (e) { /* 隐私模式算了 */ }
	}

	/** 样式层：选区跟随皮肤，其余三条是固定兜底（见底部设计约束）。 */
	function buildCss(skin: ClientSkin) {
		return [
			skin.selection.light,
			skin.selection.dark,
			":where(*){transition:" +
				"background-color .18s cubic-bezier(.25,.46,.45,.94)," +
				"border-color .18s cubic-bezier(.25,.46,.45,.94)," +
				"color .18s cubic-bezier(.25,.46,.45,.94)," +
				"fill .18s cubic-bezier(.25,.46,.45,.94)," +
				"stroke .18s cubic-bezier(.25,.46,.45,.94)," +
				"opacity .18s cubic-bezier(.25,.46,.45,.94)}",
			":where([data-composer-input],input,textarea){caret-color:var(--dsw-alias-state-business-primary)}",
			"@media (prefers-reduced-motion:reduce){:where(*){transition:none;animation:none}}",
		].join("");
	}

	/**
	 * 设置页换肤行（设置 → 通用 → 界面皮肤）。
	 * 第一枚是「原生」按钮，其后是六套色块；点击即换：localStorage 持久化 +
	 * store 驱动重渲染 + overrideTokens 同 source 覆盖换层，无需刷新。
	 * 皮肤中心激活时只持久化、不应用，并显示一行让位说明。
	 */
	function SkinRow(props: SkinRowProps) {
		const current = props.useStore((s) => s.current);
		const t = props.t;
		const h = React.createElement;
		const centerPair = React.useState(isSkinCenterActive());
		const centerActive = centerPair[0];
		const setCenterActive = centerPair[1];
		React.useEffect(() => {
			if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
			const root = document.documentElement;
			if (!root) return;
			const observer = new MutationObserver(() => setCenterActive(isSkinCenterActive()));
			observer.observe(root, { attributes: true, attributeFilter: SKIN_CENTER_ATTRS });
			return () => observer.disconnect();
		}, []);
		const options = [NATIVE].concat(SKIN_ORDER);
		return h("div", { style: { display: "flex", flexDirection: "column", gap: "10px" } },
			h("div", { style: { fontSize: "14px", fontWeight: 500, color: "var(--dsw-alias-label-primary)" } }, t("skin.title")),
			h("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px" } },
				options.map((id) => {
					const skin = SKINS[id];
					const isNative = id === NATIVE;
					const active = current === id;
					return h("button", {
						key: id,
						type: "button",
						"aria-pressed": active,
						onClick: () => props.selectSkin(id),
						style: {
							display: "inline-flex", alignItems: "center", gap: "8px",
							padding: "6px 12px 6px 8px", borderRadius: "10px", cursor: "pointer",
							fontSize: "13px", fontFamily: "inherit",
							color: "var(--dsw-alias-label-primary)",
							background: active ? "var(--dsw-alias-interactive-bg-hover)" : "transparent",
							border: "1px solid " + (active ? "var(--dsw-alias-state-business-primary)" : "var(--dsw-alias-border-l2)"),
						},
					},
						h("span", {
							style: {
								width: "18px", height: "18px", borderRadius: "50%", flex: "none",
								background: isNative ? "transparent" : "linear-gradient(135deg, " + skin.swatch[0] + " 50%, " + skin.swatch[1] + " 50%)",
								border: isNative ? "1px dashed var(--dsw-alias-border-l2)" : "1px solid var(--dsw-alias-border-l2)",
							},
						}),
						t("skin." + id),
					);
				}),
			),
			centerActive
				? h("div", { style: { fontSize: "12px", color: "var(--dsw-alias-label-tertiary)" } }, t("skin.centerActive"))
				: null,
		);
	}

	function apply(ctx: SkinClientContext) {
		ctx.effect(() => ctx.locale.register(NS, DICT), "dsh-web-skin: locale");

		let disposePalette: (() => void) | null = null;
		let styleTag: HTMLStyleElement | null = null;
		let current = readSkin();

		/** 释放调色板层与样式层（原生 / 让位 / 卸载时调用）。 */
		function releasePalette() {
			if (disposePalette) { try { disposePalette(); } catch (e) {} disposePalette = null; }
			if (styleTag) { styleTag.remove(); styleTag = null; }
		}

		/**
		 * 同步首帧标记：只有「真实皮肤 + 皮肤中心未激活」才写 html[data-dsh-web-skin]
		 * 与两个引导变量；原生 / 让位 / 未知 id 一律摘掉，避免 BOOT_CSS 的兜底色
		 * 污染官方主题。
		 */
		function syncBootMarker(id: string) {
			if (typeof document === "undefined") return;
			const root = document.documentElement;
			if (!root) return;
			const skin = SKINS[id];
			if (!skin || isSkinCenterActive()) {
				root.removeAttribute(BOOT_ATTR);
				root.style.removeProperty("--dsws-boot-l");
				root.style.removeProperty("--dsws-boot-d");
				return;
			}
			const base = skin.tokens["--dsw-alias-bg-base"];
			root.setAttribute(BOOT_ATTR, id);
			if (base) {
				root.style.setProperty("--dsws-boot-l", base.light);
				root.style.setProperty("--dsws-boot-d", base.dark);
			}
		}

		function applyPalette(id: string) {
			const skin = SKINS[id];
			releasePalette();
			if (!skin) return;
			disposePalette = ctx.theme.overrideTokens(PLUGIN_ID, skin.tokens);
			if (ENABLE_CSS_LAYER && typeof document !== "undefined") {
				styleTag = document.createElement("style");
				styleTag.dataset.plugin = PLUGIN_ID;
				styleTag.dataset.pluginCss = PLUGIN_ID + "/skin.css";
				styleTag.textContent = buildCss(skin);
				document.head.appendChild(styleTag);
			}
		}

		/** 按当前选择 + 皮肤中心状态收敛到唯一正确的表现。 */
		function syncPalette() {
			syncBootMarker(current);
			if (current === NATIVE || isSkinCenterActive()) {
				releasePalette();
				return;
			}
			applyPalette(current);
		}

		ctx.effect(() => {
			syncPalette();
			return () => {
				releasePalette();
				syncBootMarker(NATIVE);
			};
		}, "dsh-web-skin: palette");

		// 皮肤中心让位：监听 html 上的 data-dsh-skin / data-dsh-custom-theme。
		ctx.effect(() => {
			if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
			const root = document.documentElement;
			if (!root) return;
			const observer = new MutationObserver(() => syncPalette());
			observer.observe(root, { attributes: true, attributeFilter: SKIN_CENTER_ATTRS });
			return () => observer.disconnect();
		}, "dsh-web-skin: skin-center yield");

		// 设置行属于锦上添花：槽位 API 变动也不影响换肤本体。
		try {
			const store = defineStore({
				init: () => ({ current: readSkin() }),
				actions: { select: (d, id) => { d.current = id; } },
			});
			const injected = (actions: SkinActions) => {
				actions.select(readSkin());
				return {
					selectSkin: (id: string) => {
						if (id !== NATIVE && !SKINS[id]) return;
						persistSkin(id);
						current = id;
						actions.select(id);
						syncPalette();
					},
				};
			};
			ctx.slots.inject("settings.general.item", () => ctx.slots.register({
				name: "settings.general.item",
				id: "dsh-web-skin",
				order: 1000,
				store,
				locale: NS,
				inject: injected,
			}, SkinRow));
		} catch (err) {
			console.warn("[dsh-web-skin] 设置行挂载失败（皮肤本身不受影响）:", err);
		}
	}

	exports.apply = apply;
	exports.inject = inject;
	return module.exports;
}});

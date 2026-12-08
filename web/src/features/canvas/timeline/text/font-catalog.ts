/**
 * 时间线文本字体目录：token 是文档里唯一允许的字体标识。
 *
 * 字体文件由 Fontsource / 官方包在构建期同步到 `public/fonts/timeline/`，
 * 运行时按需注入 CSS，不访问网络字体。Canvas 不能使用 CSS 变量，因此这里
 * 直接声明字体包暴露的稳定 family 名；预览、就地编辑与导出都必须通过
 * `timelineTextFontStack` 取字体栈。
 *
 * 新增字体时按 §5.3 流程同时更新本目录、i18n 与 `FONT_LICENSES.md`；
 * 构建脚本 `scripts/sync-timeline-fonts.mts` 会校验本目录与字体资产一致。
 */
export const TIMELINE_TEXT_FONT_GROUP_ORDER = [
  "chinese-sans",
  "chinese-serif",
  "chinese-handwriting",
  "chinese-display",
  "sans-serif",
  "serif",
  "display",
  "handwriting",
  "monospace",
] as const;

export type TimelineTextFontCategory = (typeof TIMELINE_TEXT_FONT_GROUP_ORDER)[number];
export type TimelineTextFontStyle = "normal" | "italic";
export type TimelineTextFontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

export interface TimelineTextFontSource {
  readonly package: string;
  readonly version: string;
  readonly license: "OFL-1.1";
  readonly licenseFile: string;
  readonly packageLicenseFile?: string;
  readonly licenseUrl: string;
  readonly copyright: string;
  readonly homepage: string;
}

export interface TimelineTextFontEntry {
  readonly id: string;
  readonly family: string;
  readonly fallback: string;
  readonly labelKey: string;
  readonly category: TimelineTextFontCategory;
  /** 是否可变字体；决定 `weights` 是范围还是静态字重列表。 */
  readonly variable: boolean;
  /** CSS 中真实存在的字重；variable 为「最小 最大」，静态为空格分隔的列表。 */
  readonly weights: string;
  readonly styles: readonly TimelineTextFontStyle[];
  /** 相对包根的 CSS 文件；构建期按顺序合并为单个 index.css。 */
  readonly cssFiles: readonly string[];
  /** 仅含 italic face 的字体（如得意黑）同时声明 normal，避免默认样式回退。 */
  readonly normalStyleAlias?: boolean;
  readonly source: TimelineTextFontSource;
}

export const TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS: Record<TimelineTextFontCategory, string> = {
  "chinese-sans": "timeline.text.fontGroup.chineseSans",
  "chinese-serif": "timeline.text.fontGroup.chineseSerif",
  "chinese-handwriting": "timeline.text.fontGroup.chineseHandwriting",
  "chinese-display": "timeline.text.fontGroup.chineseDisplay",
  "sans-serif": "timeline.text.fontGroup.sansSerif",
  serif: "timeline.text.fontGroup.serif",
  display: "timeline.text.fontGroup.display",
  handwriting: "timeline.text.fontGroup.handwriting",
  monospace: "timeline.text.fontGroup.monospace",
};

/** 授权核验未通过、不得进入目录的 token（2026-12-08）。 */
export const EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES = [
  "alibaba-puhuiti",
  "harmonyos-sans",
  "misans",
  "opposans",
  "dingtalk-jinbuti",
] as const;

export const TIMELINE_TEXT_FONT_FAMILIES = [
  {
    id: "noto-sans-sc",
    family: "Noto Sans SC Variable",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "timeline.text.font.notoSansSc",
    category: "chinese-sans",
    variable: true,
    weights: "100 900",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource-variable/noto-sans-sc",
      version: "5.3.2",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Google Inc.",
      homepage: "https://fontsource.org/fonts/noto-sans-sc",
    },
  },
  {
    id: "wdxl-lubrifont-sc",
    family: "WDXL Lubrifont SC",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "timeline.text.font.wdxlLubrifontSc",
    category: "chinese-sans",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/wdxl-lubrifont-sc",
      version: "5.3.2",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2025 The WDXL Lubrifont Project Authors (https://github.com/NightFurySL2001/WD-XL-font)",
      homepage: "https://fontsource.org/fonts/wdxl-lubrifont-sc",
    },
  },
  {
    id: "smiley-sans",
    family: "Smiley Sans",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "timeline.text.font.smileySans",
    category: "chinese-sans",
    variable: false,
    weights: "400",
    styles: ["normal", "italic"],
    cssFiles: ["index.css"],
    normalStyleAlias: true,
    source: {
      package: "@fontsource/smiley-sans",
      version: "5.2.2",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright (c) 2022--2024, atelierAnchor <https://atelier-anchor.com>,\nwith Reserved Font Name <Smiley> and <得意黑>.",
      homepage: "https://fontsource.org/fonts/smiley-sans",
    },
  },
  {
    id: "noto-serif-sc",
    family: "Noto Serif SC Variable",
    fallback: "\"Songti SC\", SimSun, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.notoSerifSc",
    category: "chinese-serif",
    variable: true,
    weights: "200 900",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource-variable/noto-serif-sc",
      version: "5.3.2",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Google Inc.",
      homepage: "https://fontsource.org/fonts/noto-serif-sc",
    },
  },
  {
    id: "zcool-xiaowei",
    family: "ZCOOL XiaoWei",
    fallback: "\"Songti SC\", SimSun, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.zcoolXiaowei",
    category: "chinese-serif",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/zcool-xiaowei",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The ZCOOL XiaoWei Project Authors (https://www.github.com/googlefonts/xiaowei)",
      homepage: "https://fontsource.org/fonts/zcool-xiaowei",
    },
  },
  {
    id: "zcool-kuaile",
    family: "ZCOOL KuaiLe",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "timeline.text.font.zcoolKuaile",
    category: "chinese-display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/zcool-kuaile",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The ZCOOL KuaiLe Project Authors (https://github.com/googlefonts/zcool-kuaile)",
      homepage: "https://fontsource.org/fonts/zcool-kuaile",
    },
  },
  {
    id: "zcool-qingke-huangyou",
    family: "ZCOOL QingKe HuangYou",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "timeline.text.font.zcoolQingkeHuangyou",
    category: "chinese-display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/zcool-qingke-huangyou",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The ZCOOL QingKe HuangYou Project Authors (https://www.github.com/googlefonts/zcool-qingke-huangyou)",
      homepage: "https://fontsource.org/fonts/zcool-qingke-huangyou",
    },
  },
  {
    id: "lxgw-wenkai",
    family: "LXGW WenKai",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.lxgwWenkai",
    category: "chinese-handwriting",
    variable: false,
    weights: "300 400 700",
    styles: ["normal"],
    cssFiles: ["lxgwwenkai-light.css", "lxgwwenkai-regular.css", "lxgwwenkai-bold.css"],
    source: {
      package: "lxgw-wenkai-webfont",
      version: "1.7.0",
      license: "OFL-1.1",
      licenseFile: "OFL.txt",
      packageLicenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2021-2026 LXGW (https://github.com/lxgw/LxgwWenKai), with Reserved Font Name '霞鹜', '霞鶩', '落霞孤鹜', '落霞孤鶩' and 'LXGW'. [ADDITIONAL PERMISSION] The Reserved Font Names '霞鹜', '霞鶩', '落霞孤鹜', '落霞孤鶩' and 'LXGW' may continue to be used in Modified Versions recompiled from the Original Version, without modifications to the font source code; or in Modified Versions subsetted or converted to other formats (e.g., WOFF/WOFF2) solely for web font delivery, provided such Modified Versions are not made available as installable desktop fonts (e.g., on mainstream platforms like Google Fonts, or third-party non-commercial platforms recognized by the author @lxgw; other web font platforms please contact the author @lxgw for confirmation).\nCopyright 2020 The Klee Project Authors (https://github.com/fontworks-fonts/Klee)",
      homepage: "https://github.com/lxgw/LxgwWenKai",
    },
  },
  {
    id: "ma-shan-zheng",
    family: "Ma Shan Zheng",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.maShanZheng",
    category: "chinese-handwriting",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/ma-shan-zheng",
      version: "5.3.2",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The MaShanZheng Project Authors (https://github.com/googlefonts/mashanzheng)",
      homepage: "https://fontsource.org/fonts/ma-shan-zheng",
    },
  },
  {
    id: "zhi-mang-xing",
    family: "Zhi Mang Xing",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.zhiMangXing",
    category: "chinese-handwriting",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/zhi-mang-xing",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The ZhiMangXing Project Authors (https://github.com/googlefonts/zhimangxing)",
      homepage: "https://fontsource.org/fonts/zhi-mang-xing",
    },
  },
  {
    id: "long-cang",
    family: "Long Cang",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.longCang",
    category: "chinese-handwriting",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/long-cang",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The LongCang Project Authors (https://github.com/googlefonts/longcang)",
      homepage: "https://fontsource.org/fonts/long-cang",
    },
  },
  {
    id: "liu-jian-mao-cao",
    family: "Liu Jian Mao Cao",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "timeline.text.font.liuJianMaoCao",
    category: "chinese-handwriting",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/liu-jian-mao-cao",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The Liu Jian Mao Cao Project Authors (https://www.github.com/googlefonts/liujianmaocao)",
      homepage: "https://fontsource.org/fonts/liu-jian-mao-cao",
    },
  },
  {
    id: "inter",
    family: "Inter Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.inter",
    category: "sans-serif",
    variable: true,
    weights: "100 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/inter",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) Inter-Italic[opsz,wght].ttf: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)",
      homepage: "https://fontsource.org/fonts/inter",
    },
  },
  {
    id: "dm-sans",
    family: "DM Sans Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.dmSans",
    category: "sans-serif",
    variable: true,
    weights: "100 1000",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/dm-sans",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts) DMSans-Italic[opsz,wght].ttf: Copyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts)",
      homepage: "https://fontsource.org/fonts/dm-sans",
    },
  },
  {
    id: "montserrat",
    family: "Montserrat Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.montserrat",
    category: "sans-serif",
    variable: true,
    weights: "100 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/montserrat",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2011 The Montserrat Project Authors (https://github.com/JulietaUla/Montserrat) Montserrat-Italic[wght].ttf: Copyright 2011 The Montserrat Project Authors (https://github.com/JulietaUla/Montserrat)",
      homepage: "https://fontsource.org/fonts/montserrat",
    },
  },
  {
    id: "poppins",
    family: "Poppins",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.poppins",
    category: "sans-serif",
    variable: false,
    weights: "100 200 300 400 500 600 700 800 900",
    styles: ["normal", "italic"],
    cssFiles: [
      "100.css",
      "100-italic.css",
      "200.css",
      "200-italic.css",
      "300.css",
      "300-italic.css",
      "400.css",
      "400-italic.css",
      "500.css",
      "500-italic.css",
      "600.css",
      "600-italic.css",
      "700.css",
      "700-italic.css",
      "800.css",
      "800-italic.css",
      "900.css",
      "900-italic.css",
    ],
    source: {
      package: "@fontsource/poppins",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-ThinItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-ExtraLight.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-ExtraLightItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-Light.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-LightItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-Regular.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-Italic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-Medium.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-MediumItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-SemiBold.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-SemiBoldItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-Bold.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-BoldItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-ExtraBold.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-ExtraBoldItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-Black.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) Poppins-BlackItalic.ttf: Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins)",
      homepage: "https://fontsource.org/fonts/poppins",
    },
  },
  {
    id: "lato",
    family: "Lato",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.lato",
    category: "sans-serif",
    variable: false,
    weights: "100 300 400 700 900",
    styles: ["normal", "italic"],
    cssFiles: [
      "100.css",
      "100-italic.css",
      "300.css",
      "300-italic.css",
      "400.css",
      "400-italic.css",
      "700.css",
      "700-italic.css",
      "900.css",
      "900-italic.css",
    ],
    source: {
      package: "@fontsource/lato",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-HairlineItalic.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-Light.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-LightItalic.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-Regular.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-Italic.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-Bold.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-BoldItalic.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-Black.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1. Lato-BlackItalic.ttf: Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic (team@latofonts.com) with Reserved Font Name \"Lato\". Licensed under the SIL Open Font License, Version 1.1.",
      homepage: "https://fontsource.org/fonts/lato",
    },
  },
  {
    id: "roboto",
    family: "Roboto Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.roboto",
    category: "sans-serif",
    variable: true,
    weights: "100 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/roboto",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2011 The Roboto Project Authors (https://github.com/googlefonts/roboto-classic) Roboto-Italic[wdth,wght].ttf: Copyright 2011 The Roboto Project Authors (https://github.com/googlefonts/roboto-classic)",
      homepage: "https://fontsource.org/fonts/roboto",
    },
  },
  {
    id: "open-sans",
    family: "Open Sans Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.openSans",
    category: "sans-serif",
    variable: true,
    weights: "300 800",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/open-sans",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2020 The Open Sans Project Authors (https://github.com/googlefonts/opensans) OpenSans-Italic[wdth,wght].ttf: Copyright 2020 The Open Sans Project Authors (https://github.com/googlefonts/opensans)",
      homepage: "https://fontsource.org/fonts/open-sans",
    },
  },
  {
    id: "work-sans",
    family: "Work Sans Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.workSans",
    category: "sans-serif",
    variable: true,
    weights: "100 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/work-sans",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2019 The Work Sans Project Authors (https://github.com/weiweihuanghuang/Work-Sans) WorkSans-Italic[wght].ttf: Copyright 2019 The Work Sans Project Authors (https://github.com/weiweihuanghuang/Work-Sans)",
      homepage: "https://fontsource.org/fonts/work-sans",
    },
  },
  {
    id: "space-grotesk",
    family: "Space Grotesk Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.spaceGrotesk",
    category: "sans-serif",
    variable: true,
    weights: "300 700",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource-variable/space-grotesk",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2020 The Space Grotesk Project Authors (https://github.com/floriankarsten/space-grotesk)",
      homepage: "https://fontsource.org/fonts/space-grotesk",
    },
  },
  {
    id: "playfair-display",
    family: "Playfair Display Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "timeline.text.font.playfairDisplay",
    category: "serif",
    variable: true,
    weights: "400 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/playfair-display",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2017 The Playfair Display Project Authors (https://github.com/clauseggers/Playfair-Display), with Reserved Font Name \"Playfair Display\". PlayfairDisplay-Italic[wght].ttf: Copyright 2017 The Playfair Display Project Authors (https://github.com/clauseggers/Playfair-Display), with Reserved Font Name \"Playfair Display\".",
      homepage: "https://fontsource.org/fonts/playfair-display",
    },
  },
  {
    id: "lora",
    family: "Lora Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "timeline.text.font.lora",
    category: "serif",
    variable: true,
    weights: "400 700",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/lora",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2011 The Lora Project Authors (https://github.com/cyrealtype/Lora-Cyrillic), with Reserved Font Name \"Lora\". Lora-Italic[wght].ttf: Copyright 2011 The Lora Project Authors (https://github.com/cyrealtype/Lora-Cyrillic), with Reserved Font Name \"Lora\".",
      homepage: "https://fontsource.org/fonts/lora",
    },
  },
  {
    id: "merriweather",
    family: "Merriweather Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "timeline.text.font.merriweather",
    category: "serif",
    variable: true,
    weights: "300 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/merriweather",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2024 The Merriweather Project Authors (https://github.com/EbenSorkin/Merriweather4) with Reserved Font Name \"Merriweather\". Merriweather-Italic[opsz,wdth,wght].ttf: Copyright 2024 The Merriweather Project Authors (https://github.com/EbenSorkin/Merriweather4) with Reserved Font Name \"Merriweather\".",
      homepage: "https://fontsource.org/fonts/merriweather",
    },
  },
  {
    id: "dm-serif-display",
    family: "DM Serif Display",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "timeline.text.font.dmSerifDisplay",
    category: "serif",
    variable: false,
    weights: "400",
    styles: ["normal", "italic"],
    cssFiles: ["400.css", "400-italic.css"],
    source: {
      package: "@fontsource/dm-serif-display",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2014 - 2017 Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name 'Source'. Copyright 2019 Google LLC. DMSerifDisplay-Italic.ttf: Copyright 2014 - 2017 Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name 'Source'. Copyright 2019 Google LLC.",
      homepage: "https://fontsource.org/fonts/dm-serif-display",
    },
  },
  {
    id: "fraunces",
    family: "Fraunces Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "timeline.text.font.fraunces",
    category: "serif",
    variable: true,
    weights: "100 900",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/fraunces",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2020 The Fraunces Project Authors (github.com/undercasetype/Fraunces) Fraunces-Italic[SOFT,WONK,opsz,wght].ttf: Copyright 2020 The Fraunces Project Authors (github.com/undercasetype/Fraunces)",
      homepage: "https://fontsource.org/fonts/fraunces",
    },
  },
  {
    id: "abril-fatface",
    family: "Abril Fatface",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "timeline.text.font.abrilFatface",
    category: "serif",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/abril-fatface",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright (c) 2011, Copyright (c) 2011, TypeTogether (www.type-together.com info@type-together.com), with Reserved Font Names \"Abril\" and \"Abril Fatface\"",
      homepage: "https://fontsource.org/fonts/abril-fatface",
    },
  },
  {
    id: "bebas-neue",
    family: "Bebas Neue",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.bebasNeue",
    category: "display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/bebas-neue",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2019 The Bebas Neue Project Authors (https://github.com/dharmatype/Bebas-Neue)",
      homepage: "https://fontsource.org/fonts/bebas-neue",
    },
  },
  {
    id: "anton",
    family: "Anton",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.anton",
    category: "display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/anton",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2020 The Anton Project Authors (https://github.com/googlefonts/AntonFont.git)",
      homepage: "https://fontsource.org/fonts/anton",
    },
  },
  {
    id: "oswald",
    family: "Oswald Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.oswald",
    category: "display",
    variable: true,
    weights: "200 700",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource-variable/oswald",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont)",
      homepage: "https://fontsource.org/fonts/oswald",
    },
  },
  {
    id: "archivo-black",
    family: "Archivo Black",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.archivoBlack",
    category: "display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/archivo-black",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2017 The Archivo Black Project Authors (https://github.com/Omnibus-Type/ArchivoBlack)",
      homepage: "https://fontsource.org/fonts/archivo-black",
    },
  },
  {
    id: "alfa-slab-one",
    family: "Alfa Slab One",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.alfaSlabOne",
    category: "display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/alfa-slab-one",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2016 The Alfa Slab One Project Authors (http://www.jmsole.cl | info@jmsole.cl), with Reserved Font Name \"Alfa Slab\".",
      homepage: "https://fontsource.org/fonts/alfa-slab-one",
    },
  },
  {
    id: "staatliches",
    family: "Staatliches",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "timeline.text.font.staatliches",
    category: "display",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/staatliches",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The Staatliches Project Authors (https://github.com/googlefonts/staatliches)",
      homepage: "https://fontsource.org/fonts/staatliches",
    },
  },
  {
    id: "caveat",
    family: "Caveat Variable",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "timeline.text.font.caveat",
    category: "handwriting",
    variable: true,
    weights: "400 700",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource-variable/caveat",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2014 The Caveat Project Authors (https://github.com/googlefonts/caveat)",
      homepage: "https://fontsource.org/fonts/caveat",
    },
  },
  {
    id: "dancing-script",
    family: "Dancing Script Variable",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "timeline.text.font.dancingScript",
    category: "handwriting",
    variable: true,
    weights: "400 700",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource-variable/dancing-script",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2016 The Dancing Script Project Authors (https://github.com/googlefonts/DancingScript), with Reserved Font Name 'Dancing Script'.",
      homepage: "https://fontsource.org/fonts/dancing-script",
    },
  },
  {
    id: "pacifico",
    family: "Pacifico",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "timeline.text.font.pacifico",
    category: "handwriting",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/pacifico",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2018 The Pacifico Project Authors (https://github.com/googlefonts/Pacifico)",
      homepage: "https://fontsource.org/fonts/pacifico",
    },
  },
  {
    id: "lobster",
    family: "Lobster",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "timeline.text.font.lobster",
    category: "handwriting",
    variable: false,
    weights: "400",
    styles: ["normal"],
    cssFiles: ["index.css"],
    source: {
      package: "@fontsource/lobster",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2010 The Lobster Project Authors (https://github.com/impallari/The-Lobster-Font), with Reserved Font Name \"Lobster\".",
      homepage: "https://fontsource.org/fonts/lobster",
    },
  },
  {
    id: "jetbrains-mono",
    family: "JetBrains Mono Variable",
    fallback: "ui-monospace, SFMono-Regular, Consolas, monospace",
    labelKey: "timeline.text.font.jetbrainsMono",
    category: "monospace",
    variable: true,
    weights: "100 800",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/jetbrains-mono",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) JetBrainsMono-Italic[wght].ttf: Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)",
      homepage: "https://fontsource.org/fonts/jetbrains-mono",
    },
  },
  {
    id: "roboto-mono",
    family: "Roboto Mono Variable",
    fallback: "ui-monospace, SFMono-Regular, Consolas, monospace",
    labelKey: "timeline.text.font.robotoMono",
    category: "monospace",
    variable: true,
    weights: "100 700",
    styles: ["normal", "italic"],
    cssFiles: ["index.css", "wght-italic.css"],
    source: {
      package: "@fontsource-variable/roboto-mono",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2015 The Roboto Mono Project Authors (https://github.com/googlefonts/robotomono) RobotoMono-Italic[wght].ttf: Copyright 2015 The Roboto Mono Project Authors (https://github.com/googlefonts/robotomono)",
      homepage: "https://fontsource.org/fonts/roboto-mono",
    },
  },
  {
    id: "space-mono",
    family: "Space Mono",
    fallback: "ui-monospace, SFMono-Regular, Consolas, monospace",
    labelKey: "timeline.text.font.spaceMono",
    category: "monospace",
    variable: false,
    weights: "400 700",
    styles: ["normal", "italic"],
    cssFiles: ["400.css", "400-italic.css", "700.css", "700-italic.css"],
    source: {
      package: "@fontsource/space-mono",
      version: "5.3.1",
      license: "OFL-1.1",
      licenseFile: "LICENSE",
      licenseUrl: "https://openfontlicense.org",
      copyright: "Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono) SpaceMono-Italic.ttf: Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono) SpaceMono-Bold.ttf: Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono) SpaceMono-BoldItalic.ttf: Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono)",
      homepage: "https://fontsource.org/fonts/space-mono",
    },
  },
] as const satisfies readonly TimelineTextFontEntry[];

export type TimelineTextFontFamily = (typeof TIMELINE_TEXT_FONT_FAMILIES)[number]["id"];

/** 默认字体：固定为非中文无衬线 `inter`（规范第 4 节第 8 条）。 */
export const DEFAULT_TIMELINE_TEXT_FONT_FAMILY: TimelineTextFontFamily = "inter";

export function isTimelineTextFontFamily(value: unknown): value is TimelineTextFontFamily {
  return (
    typeof value === "string" &&
    TIMELINE_TEXT_FONT_FAMILIES.some((font) => font.id === value)
  );
}

export function timelineTextFontEntry(fontFamily: TimelineTextFontFamily): TimelineTextFontEntry {
  return TIMELINE_TEXT_FONT_FAMILIES.find((font) => font.id === fontFamily)
    ?? TIMELINE_TEXT_FONT_FAMILIES[0];
}

/** Canvas `font` 与 `document.fonts.load` 共用的字体栈。 */
export function timelineTextFontStack(fontFamily: TimelineTextFontFamily): string {
  const entry = timelineTextFontEntry(fontFamily);
  return `"${entry.family}", ${entry.fallback}`;
}

/** 字体加载使用的 family 名（不含回退），与构建期 CSS 声明一致。 */
export function timelineTextFontFaceFamily(fontFamily: TimelineTextFontFamily): string {
  return timelineTextFontEntry(fontFamily).family;
}

/** 目录声明的真实字重，升序；选择器只提供这些字重。 */
export function timelineTextFontWeights(
  fontFamily: TimelineTextFontFamily,
): readonly TimelineTextFontWeight[] {
  const entry = timelineTextFontEntry(fontFamily);
  const parts = entry.weights.trim().split(/\s+/).map(Number);
  if (entry.variable && parts.length === 2) {
    const [min, max] = parts;
    const weights: TimelineTextFontWeight[] = [];
    for (let weight = 100; weight <= 900; weight += 100) {
      if (weight >= min && weight <= max) weights.push(weight as TimelineTextFontWeight);
    }
    return weights;
  }
  // 静态字重列表已由 validateTimelineTextFontCatalog 校验为 100–900 的整百值。
  return parts as TimelineTextFontWeight[];
}

export function timelineTextFontSupportsStyle(
  fontFamily: TimelineTextFontFamily,
  fontStyle: TimelineTextFontStyle,
): boolean {
  return timelineTextFontEntry(fontFamily).styles.includes(fontStyle);
}

/** 切换字体时把字重落到目标字体实际存在的最近字重。 */
export function timelineTextFontNearestWeight(
  fontFamily: TimelineTextFontFamily,
  weight: number,
): TimelineTextFontWeight {
  const weights = timelineTextFontWeights(fontFamily);
  return weights.reduce(
    (best, candidate) =>
      Math.abs(candidate - weight) < Math.abs(best - weight) ? candidate : best,
    weights[0] ?? 400,
  );
}

/** 目录条目的 token 已收窄到白名单联合类型，供选择器直接调用字体助手。 */
export type TimelineTextFontOption = TimelineTextFontEntry & {
  readonly id: TimelineTextFontFamily;
};

export interface TimelineTextFontGroup {
  readonly category: TimelineTextFontCategory;
  readonly labelKey: string;
  readonly fonts: readonly TimelineTextFontOption[];
}

/** 选择器分组：中文优先，组内保持目录顺序。 */
export function timelineTextFontGroups(): readonly TimelineTextFontGroup[] {
  return TIMELINE_TEXT_FONT_GROUP_ORDER.map((category) => ({
    category,
    labelKey: TIMELINE_TEXT_FONT_GROUP_LABEL_KEYS[category],
    fonts: TIMELINE_TEXT_FONT_FAMILIES.filter((font) => font.category === category),
  })).filter((group) => group.fonts.length > 0);
}

/** 构建设计期与测试共用的目录校验；返回错误列表，空数组表示通过。 */
export function validateTimelineTextFontCatalog(
  entries: readonly TimelineTextFontEntry[] = TIMELINE_TEXT_FONT_FAMILIES,
): string[] {
  const errors: string[] = [];
  if (entries.length !== 40) errors.push(`字体数量应为 40，实际 ${entries.length}`);
  const ids = new Set<string>();
  let chinese = 0;
  let nonChinese = 0;
  const categories = new Set<TimelineTextFontCategory>(TIMELINE_TEXT_FONT_GROUP_ORDER);
  for (const entry of entries) {
    if (!entry.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) {
      errors.push(`非法 token: ${entry.id}`);
    }
    if (ids.has(entry.id)) errors.push(`重复 token: ${entry.id}`);
    ids.add(entry.id);
    if (entry.category.startsWith("chinese-")) chinese += 1;
    else nonChinese += 1;
    if (!categories.has(entry.category)) errors.push(`未知类别: ${entry.id} ${entry.category}`);
    if (!entry.family.trim()) errors.push(`缺少字体族名: ${entry.id}`);
    if (!entry.fallback.trim()) errors.push(`缺少回退栈: ${entry.id}`);
    if (!entry.labelKey.trim()) errors.push(`缺少标签 key: ${entry.id}`);
    if (!entry.weights.trim()) {
      errors.push(`缺少字重: ${entry.id}`);
    } else {
      const weights = entry.weights.trim().split(/\s+/).map(Number);
      if (
        weights.length === 0 ||
        (entry.variable && weights.length !== 2) ||
        (!entry.variable && weights.length < 1) ||
        weights.some((weight) => !Number.isInteger(weight) || weight < 100 || weight > 1000 || weight % 100 !== 0) ||
        weights.some((weight, index) => index > 0 && weight <= weights[index - 1])
      ) {
        errors.push(`非法字重: ${entry.id} ${entry.weights}`);
      }
    }
    if (entry.styles.length === 0) errors.push(`缺少样式: ${entry.id}`);
    if (entry.cssFiles.length === 0) errors.push(`缺少 CSS: ${entry.id}`);
    if (!entry.source.package.trim()) errors.push(`缺少来源包: ${entry.id}`);
    else if (entry.variable !== entry.source.package.startsWith("@fontsource-variable/")) {
      errors.push(`variable 标记与来源包不一致: ${entry.id}`);
    }
    if (!entry.source.version.trim()) errors.push(`缺少来源版本: ${entry.id}`);
    if (entry.source.license !== "OFL-1.1") errors.push(`许可证不是 OFL-1.1: ${entry.id}`);
    if (!entry.source.licenseFile.trim()) errors.push(`缺少许可证文件: ${entry.id}`);
    if (!entry.source.licenseUrl.trim()) errors.push(`缺少许可证地址: ${entry.id}`);
    if (!entry.source.copyright.trim()) errors.push(`缺少版权声明: ${entry.id}`);
    if (!entry.source.homepage.trim()) errors.push(`缺少来源主页: ${entry.id}`);
    if ((EXCLUDED_TIMELINE_TEXT_FONT_FAMILIES as readonly string[]).includes(entry.id)) {
      errors.push(`授权核验排除的 token 不得进入目录: ${entry.id}`);
    }
  }
  if (chinese !== 12) errors.push(`中文字体应为 12，实际 ${chinese}`);
  if (nonChinese !== 28) errors.push(`非中文字体应为 28，实际 ${nonChinese}`);
  if (!ids.has(DEFAULT_TIMELINE_TEXT_FONT_FAMILY)) {
    errors.push(`默认字体不在目录中: ${DEFAULT_TIMELINE_TEXT_FONT_FAMILY}`);
  }
  return errors;
}

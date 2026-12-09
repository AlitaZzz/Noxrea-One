/**
 * Web 共享字体目录：id 是文档中唯一允许的字体标识，token 是资产目录名。
 *
 * 当前 40 个条目的 id 与 token 相同（均保留既有 kebab-case 持久化值）；
 * 字体文件由 Fontsource / 官方包在构建期同步到 `public/fonts/<token>/`，
 * 运行时按需注入 CSS，不访问网络字体。Canvas 不能使用 CSS 变量，因此这里
 * 直接声明字体包暴露的稳定 family 名；预览、就地编辑与导出都必须通过
 * `fontStack` 取字体栈。
 *
 * 新增字体按 `specs/web/font-library.md` §9 同时更新本目录、i18n 与
 * `FONT_LICENSES.md`；构建脚本 `scripts/sync-fonts.mts` 会校验本目录与
 * 字体资产一致。
 */
export const FONT_GROUP_ORDER = [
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

export type FontCategory = (typeof FONT_GROUP_ORDER)[number];
export type FontStyle = "normal" | "italic";
export type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

export interface FontSource {
  readonly package: string;
  readonly version: string;
  readonly license: "OFL-1.1";
  readonly licenseFile: string;
  readonly packageLicenseFile?: string;
  readonly licenseUrl: string;
  readonly copyright: string;
  readonly homepage: string;
}

export interface FontCatalogEntry {
  readonly id: string;
  readonly token: string;
  readonly family: string;
  readonly fallback: string;
  readonly labelKey: string;
  readonly category: FontCategory;
  /** 是否可变字体；决定 `weights` 是范围还是静态字重列表。 */
  readonly variable: boolean;
  /** CSS 中真实存在的字重；variable 为「最小 最大」，静态为空格分隔的列表。 */
  readonly weights: string;
  readonly styles: readonly FontStyle[];
  /** 相对包根的 CSS 文件；构建期按顺序合并为单个 index.css。 */
  readonly cssFiles: readonly string[];
  /** 仅含 italic face 的字体（如得意黑）同时声明 normal，避免默认样式回退。 */
  readonly normalStyleAlias?: boolean;
  readonly source: FontSource;
}

export const FONT_GROUP_LABEL_KEYS: Record<FontCategory, string> = {
  "chinese-sans": "fonts.group.chinese-sans",
  "chinese-serif": "fonts.group.chinese-serif",
  "chinese-handwriting": "fonts.group.chinese-handwriting",
  "chinese-display": "fonts.group.chinese-display",
  "sans-serif": "fonts.group.sans-serif",
  serif: "fonts.group.serif",
  display: "fonts.group.display",
  handwriting: "fonts.group.handwriting",
  monospace: "fonts.group.monospace",
};

/** 授权核验未通过、不得进入目录的 token（2026-12-08）。 */
export const EXCLUDED_FONT_FAMILIES = [
  "alibaba-puhuiti",
  "harmonyos-sans",
  "misans",
  "opposans",
  "dingtalk-jinbuti",
] as const;

export const FONT_FAMILIES = [
  {
    id: "noto-sans-sc",
    token: "noto-sans-sc",
    family: "Noto Sans SC Variable",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "fonts.family.noto-sans-sc",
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
    token: "wdxl-lubrifont-sc",
    family: "WDXL Lubrifont SC",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "fonts.family.wdxl-lubrifont-sc",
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
    token: "smiley-sans",
    family: "Smiley Sans",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "fonts.family.smiley-sans",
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
    token: "noto-serif-sc",
    family: "Noto Serif SC Variable",
    fallback: "\"Songti SC\", SimSun, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.noto-serif-sc",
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
    token: "zcool-xiaowei",
    family: "ZCOOL XiaoWei",
    fallback: "\"Songti SC\", SimSun, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.zcool-xiaowei",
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
    token: "zcool-kuaile",
    family: "ZCOOL KuaiLe",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "fonts.family.zcool-kuaile",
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
    token: "zcool-qingke-huangyou",
    family: "ZCOOL QingKe HuangYou",
    fallback: "\"PingFang SC\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif",
    labelKey: "fonts.family.zcool-qingke-huangyou",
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
    token: "lxgw-wenkai",
    family: "LXGW WenKai",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.lxgw-wenkai",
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
    token: "ma-shan-zheng",
    family: "Ma Shan Zheng",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.ma-shan-zheng",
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
    token: "zhi-mang-xing",
    family: "Zhi Mang Xing",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.zhi-mang-xing",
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
    token: "long-cang",
    family: "Long Cang",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.long-cang",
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
    token: "liu-jian-mao-cao",
    family: "Liu Jian Mao Cao",
    fallback: "\"Kaiti SC\", KaiTi, STKaiti, \"Noto Serif CJK SC\", serif",
    labelKey: "fonts.family.liu-jian-mao-cao",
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
    token: "inter",
    family: "Inter Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.inter",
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
    token: "dm-sans",
    family: "DM Sans Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.dm-sans",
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
    token: "montserrat",
    family: "Montserrat Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.montserrat",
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
    token: "poppins",
    family: "Poppins",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.poppins",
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
    token: "lato",
    family: "Lato",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.lato",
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
    token: "roboto",
    family: "Roboto Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.roboto",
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
    token: "open-sans",
    family: "Open Sans Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.open-sans",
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
    token: "work-sans",
    family: "Work Sans Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.work-sans",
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
    token: "space-grotesk",
    family: "Space Grotesk Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.space-grotesk",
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
    token: "playfair-display",
    family: "Playfair Display Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "fonts.family.playfair-display",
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
    token: "lora",
    family: "Lora Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "fonts.family.lora",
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
    token: "merriweather",
    family: "Merriweather Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "fonts.family.merriweather",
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
    token: "dm-serif-display",
    family: "DM Serif Display",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "fonts.family.dm-serif-display",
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
    token: "fraunces",
    family: "Fraunces Variable",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "fonts.family.fraunces",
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
    token: "abril-fatface",
    family: "Abril Fatface",
    fallback: "Georgia, \"Times New Roman\", serif",
    labelKey: "fonts.family.abril-fatface",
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
    token: "bebas-neue",
    family: "Bebas Neue",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.bebas-neue",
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
    token: "anton",
    family: "Anton",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.anton",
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
    token: "oswald",
    family: "Oswald Variable",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.oswald",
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
    token: "archivo-black",
    family: "Archivo Black",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.archivo-black",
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
    token: "alfa-slab-one",
    family: "Alfa Slab One",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.alfa-slab-one",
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
    token: "staatliches",
    family: "Staatliches",
    fallback: "system-ui, -apple-system, \"Segoe UI\", sans-serif",
    labelKey: "fonts.family.staatliches",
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
    token: "caveat",
    family: "Caveat Variable",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "fonts.family.caveat",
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
    token: "dancing-script",
    family: "Dancing Script Variable",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "fonts.family.dancing-script",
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
    token: "pacifico",
    family: "Pacifico",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "fonts.family.pacifico",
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
    token: "lobster",
    family: "Lobster",
    fallback: "\"Segoe Script\", \"Bradley Hand\", cursive",
    labelKey: "fonts.family.lobster",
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
    token: "jetbrains-mono",
    family: "JetBrains Mono Variable",
    fallback: "ui-monospace, SFMono-Regular, Consolas, monospace",
    labelKey: "fonts.family.jetbrains-mono",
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
    token: "roboto-mono",
    family: "Roboto Mono Variable",
    fallback: "ui-monospace, SFMono-Regular, Consolas, monospace",
    labelKey: "fonts.family.roboto-mono",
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
    token: "space-mono",
    family: "Space Mono",
    fallback: "ui-monospace, SFMono-Regular, Consolas, monospace",
    labelKey: "fonts.family.space-mono",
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
] as const satisfies readonly FontCatalogEntry[];

export type FontFamily = (typeof FONT_FAMILIES)[number]["id"];
export type FontLabelKey = `fonts.family.${string}`;
export type FontGroupLabelKey = `fonts.group.${string}`;

export interface FontEntry {
  readonly id: FontFamily;
  readonly token: string;
  readonly family: string;
  readonly stack: string;
  readonly category: FontCategory;
  readonly variable: boolean;
  readonly weights: readonly FontWeight[];
  readonly styles: readonly FontStyle[];
  readonly labelKey: FontLabelKey;
}

export interface FontGroup {
  readonly category: FontCategory;
  readonly labelKey: FontGroupLabelKey;
  readonly fonts: readonly FontEntry[];
}

function weightsOf(entry: FontCatalogEntry): readonly FontWeight[] {
  const parts = entry.weights.trim().split(/\s+/).map(Number);
  if (entry.variable && parts.length === 2) {
    const [min, max] = parts;
    const weights: FontWeight[] = [];
    for (let weight = 100; weight <= 900; weight += 100) {
      if (weight >= min && weight <= max) weights.push(weight as FontWeight);
    }
    return weights;
  }
  // 静态字重列表已由 validateFontCatalogEntries 校验为 100–900 的整百值。
  return parts as FontWeight[];
}

function toFontEntry(entry: FontCatalogEntry): FontEntry {
  return {
    id: entry.id as FontFamily,
    token: entry.token,
    family: entry.family,
    stack: `"${entry.family}", ${entry.fallback}`,
    category: entry.category,
    variable: entry.variable,
    weights: weightsOf(entry),
    styles: entry.styles,
    labelKey: entry.labelKey as FontLabelKey,
  };
}

function fontCatalogEntry(fontFamily: FontFamily): FontCatalogEntry {
  const entry = FONT_FAMILIES.find((font) => font.id === fontFamily);
  if (!entry) throw new Error(`未知字体: ${fontFamily}`);
  return entry;
}

export function isFontFamily(value: unknown): value is FontFamily {
  return typeof value === "string" && FONT_FAMILIES.some((font) => font.id === value);
}

export function fontEntry(fontFamily: FontFamily): FontEntry {
  return toFontEntry(fontCatalogEntry(fontFamily));
}

/** Canvas font 与 document.fonts.load 共用的字体栈。 */
export function fontStack(fontFamily: FontFamily): string {
  return fontEntry(fontFamily).stack;
}

/** 字体加载使用的 family 名（不含回退），与构建期 CSS 声明一致。 */
export function fontFaceFamily(fontFamily: FontFamily): string {
  return fontCatalogEntry(fontFamily).family;
}

/** 目录声明的真实字重，升序；选择器只提供这些字重。 */
export function fontWeights(fontFamily: FontFamily): readonly FontWeight[] {
  return weightsOf(fontCatalogEntry(fontFamily));
}

export function fontSupportsStyle(
  fontFamily: FontFamily,
  fontStyle: FontStyle,
): boolean {
  return fontCatalogEntry(fontFamily).styles.includes(fontStyle);
}

/** 切换字体时把字重落到目标字体实际存在的最近字重。 */
export function fontNearestWeight(fontFamily: FontFamily, weight: number): FontWeight {
  const weights = fontWeights(fontFamily);
  return weights.reduce(
    (best, candidate) =>
      Math.abs(candidate - weight) < Math.abs(best - weight) ? candidate : best,
    weights[0] ?? 400,
  );
}

/** 选择器分组：中文优先，组内保持目录顺序。 */
export function fontGroups(): readonly FontGroup[] {
  return FONT_GROUP_ORDER.map((category) => ({
    category,
    labelKey: FONT_GROUP_LABEL_KEYS[category] as FontGroupLabelKey,
    fonts: FONT_FAMILIES.filter((font) => font.category === category).map(toFontEntry),
  })).filter((group) => group.fonts.length > 0);
}

/** 构建期与测试共用的目录校验；返回错误列表，空数组表示通过。 */
export function validateFontCatalogEntries(
  entries: readonly FontCatalogEntry[] = FONT_FAMILIES,
): string[] {
  const errors: string[] = [];
  if (entries.length !== 40) errors.push(`字体数量应为 40，实际 ${entries.length}`);
  const ids = new Set<string>();
  const tokens = new Set<string>();
  let chinese = 0;
  let nonChinese = 0;
  const categories = new Set<FontCategory>(FONT_GROUP_ORDER);
  for (const entry of entries) {
    if (!entry.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id)) {
      errors.push(`非法字体 id: ${entry.id}`);
    }
    if (ids.has(entry.id)) errors.push(`重复字体 id: ${entry.id}`);
    ids.add(entry.id);
    if (!entry.token || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.token)) {
      errors.push(`非法资源 token: ${entry.token}`);
    }
    if (tokens.has(entry.token)) errors.push(`重复资源 token: ${entry.token}`);
    tokens.add(entry.token);
    if (entry.category.startsWith("chinese-")) chinese += 1;
    else nonChinese += 1;
    if (!categories.has(entry.category)) errors.push(`未知类别: ${entry.id} ${entry.category}`);
    if (!entry.family.trim()) errors.push(`缺少字体族名: ${entry.id}`);
    if (!entry.fallback.trim()) errors.push(`缺少回退栈: ${entry.id}`);
    if (!entry.labelKey.trim()) errors.push(`缺少标签 key: ${entry.id}`);
    else if (!entry.labelKey.startsWith("fonts.family.")) {
      errors.push(`标签 key 前缀错误: ${entry.id} ${entry.labelKey}`);
    }
    if (!entry.weights.trim()) {
      errors.push(`缺少字重: ${entry.id}`);
    } else {
      const weights = entry.weights.trim().split(/\s+/).map(Number);
      if (
        weights.length === 0 ||
        (entry.variable && weights.length !== 2) ||
        (!entry.variable && weights.length < 1) ||
        weights.some((weight) => !Number.isInteger(weight) || weight < 100 || weight > (entry.variable ? 1000 : 900) || weight % 100 !== 0) ||
        weights.some((weight, index) => index > 0 && weight <= weights[index - 1])
      ) {
        errors.push(`非法字重: ${entry.id} ${entry.weights}`);
      }
    }
    if (entry.styles.length === 0) errors.push(`缺少样式: ${entry.id}`);
    else if (entry.styles.some((style) => style !== "normal" && style !== "italic")) {
      errors.push(`非法样式: ${entry.id}`);
    }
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
    if ((EXCLUDED_FONT_FAMILIES as readonly string[]).includes(entry.id)) {
      errors.push(`授权核验排除的 token 不得进入目录: ${entry.id}`);
    }
  }
  if (chinese !== 12) errors.push(`中文字体应为 12，实际 ${chinese}`);
  if (nonChinese !== 28) errors.push(`非中文字体应为 28，实际 ${nonChinese}`);
  for (const category of FONT_GROUP_ORDER) {
    const key = FONT_GROUP_LABEL_KEYS[category];
    if (!key || !key.startsWith("fonts.group.")) {
      errors.push(`分组标签 key 错误: ${category} ${key ?? ""}`);
    }
  }
  return errors;
}

export function validateFontCatalog(): void {
  const errors = validateFontCatalogEntries(FONT_FAMILIES);
  if (errors.length > 0) {
    throw new Error(`字体目录校验失败:\n${errors.join("\n")}`);
  }
}

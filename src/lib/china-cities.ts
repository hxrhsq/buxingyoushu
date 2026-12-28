/**
 * 全国标准城市字典（直辖市 / 地级市 / 自治州首府及主流县级旅游城市 / 港澳台）。
 *
 * 作用：
 * 1. 替代过去只有 17 城的硬编码接口白名单，允许用户自由选择全国 330+ 座城市；
 * 2. 同时守住参数白名单安全：任何任意拼装字符串、控制字符、虚构地名在发起飞猪/高德调用前直接拦截（0 外部消耗）；
 * 3. 支持按中文名、省份、全拼、拼音首字母快速搜索，并自动归一化常见后缀（如「成都市」→「成都」）。
 */

export interface ChinaCityEntry {
  /** 标准短城市名（不带「市」后缀，与飞猪 / 高德 region 口径一致） */
  name: string;
  /** 所属省级行政区，用于分组展示与搜索 */
  province: string;
  /** 全拼（小写无空格） */
  pinyin: string;
  /** 拼音首字母（小写） */
  initials: string;
  /** 常见全称别名（如自治州全称），归一化时可识别 */
  aliases?: readonly string[];
}

/** 紧凑原始表：[省份, "城市|pinyin|initials|alias1,alias2", ...] */
const RAW_PROVINCE_CITIES: readonly [string, readonly string[]][] = [
  [
    "直辖市·港澳台",
    [
      "北京|beijing|bj",
      "上海|shanghai|sh",
      "天津|tianjin|tj",
      "重庆|chongqing|cq",
      "香港|xianggang|xg|香港特别行政区",
      "澳门|aomen|am|澳门特别行政区",
      "台北|taibei|tb",
      "高雄|gaoxiong|gx",
    ],
  ],
  [
    "江苏",
    [
      "南京|nanjing|nj",
      "苏州|suzhou|sz",
      "扬州|yangzhou|yz",
      "无锡|wuxi|wx",
      "常州|changzhou|cz",
      "镇江|zhenjiang|zj",
      "南通|nantong|nt",
      "泰州|taizhou|tz",
      "徐州|xuzhou|xz",
      "淮安|huaian|ha",
      "盐城|yancheng|yc",
      "连云港|lianyungang|lyg",
      "宿迁|suqian|sq",
      "昆山|kunshan|ks",
      "常熟|changshu|cs",
      "宜兴|yixing|yx",
    ],
  ],
  [
    "浙江",
    [
      "杭州|hangzhou|hz",
      "宁波|ningbo|nb",
      "绍兴|shaoxing|sx",
      "温州|wenzhou|wz",
      "嘉兴|jiaxing|jx",
      "湖州|huzhou|huz",
      "金华|jinhua|jh",
      "衢州|quzhou|qz",
      "舟山|zhoushan|zs",
      "台州|taizhou|tz",
      "丽水|lishui|ls",
      "义乌|yiwu|yw",
      "桐乡|tongxiang|tx",
      "安吉|anji|aj",
    ],
  ],
  [
    "山东",
    [
      "济南|jinan|jn",
      "青岛|qingdao|qd",
      "烟台|yantai|yt",
      "威海|weihai|wh",
      "淄博|zibo|zb",
      "潍坊|weifang|wf",
      "济宁|jining|jni",
      "泰安|taian|ta",
      "日照|rizhao|rz",
      "临沂|linyi|ly",
      "德州|dezhou|dz",
      "聊城|liaocheng|lc",
      "滨州|binzhou|bz",
      "东营|dongying|dy",
      "枣庄|zaozhuang|zz",
      "菏泽|heze|hz",
      "曲阜|qufu|qf",
    ],
  ],
  [
    "安徽",
    [
      "合肥|hefei|hf",
      "黄山|huangshan|hs",
      "芜湖|wuhu|wh",
      "安庆|anqing|aq",
      "池州|chizhou|cz",
      "宣城|xuancheng|xc",
      "马鞍山|maanshan|mas",
      "铜陵|tongling|tl",
      "滁州|chuzhou|chz",
      "蚌埠|bengbu|bb",
      "阜阳|fuyang|fy",
      "淮南|huainan|hn",
      "淮北|huaibei|hb",
      "宿州|suzhou|sz",
      "六安|luan|la",
      "亳州|bozhou|bz",
    ],
  ],
  [
    "福建",
    [
      "福州|fuzhou|fz",
      "厦门|xiamen|xm",
      "泉州|quanzhou|qz",
      "漳州|zhangzhou|zz",
      "莆田|putian|pt",
      "三明|sanming|sm",
      "南平|nanping|np",
      "龙岩|longyan|ly",
      "宁德|ningde|nd",
      "武夷山|wuyishan|wys",
    ],
  ],
  [
    "江西",
    [
      "南昌|nanchang|nc",
      "景德镇|jingdezhen|jdz",
      "九江|jiujiang|jj",
      "上饶|shangrao|sr",
      "赣州|ganzhou|gz",
      "吉安|jian|ja",
      "宜春|yichun|yc",
      "抚州|fuzhou|fuz",
      "萍乡|pingxiang|px",
      "新余|xinyu|xy",
      "鹰潭|yingtan|yt",
      "婺源|wuyuan|wy",
    ],
  ],
  [
    "广东",
    [
      "广州|guangzhou|gz",
      "深圳|shenzhen|sz",
      "珠海|zhuhai|zh",
      "佛山|foshan|fs",
      "东莞|dongguan|dg",
      "中山|zhongshan|zs",
      "惠州|huizhou|hz",
      "江门|jiangmen|jm",
      "汕头|shantou|st",
      "潮州|chaozhou|cz",
      "揭阳|jieyang|jy",
      "汕尾|shanwei|sw",
      "湛江|zhanjiang|zj",
      "茂名|maoming|mm",
      "阳江|yangjiang|yj",
      "肇庆|zhaoqing|zq",
      "清远|qingyuan|qy",
      "韶关|shaoguan|sg",
      "梅州|meizhou|mz",
      "河源|heyuan|hy",
      "云浮|yunfu|yf",
      "顺德|shunde|sd",
    ],
  ],
  [
    "广西",
    [
      "南宁|nanning|nn",
      "桂林|guilin|gl",
      "柳州|liuzhou|lz",
      "北海|beihai|bh",
      "梧州|wuzhou|wz",
      "钦州|qinzhou|qz",
      "防城港|fangchenggang|fcg",
      "玉林|yulin|yl",
      "百色|baise|bs",
      "贺州|hezhou|hz",
      "河池|hechi|hc",
      "来宾|laibin|lb",
      "崇左|chongzuo|cz",
      "贵港|guigang|gg",
      "阳朔|yangshuo|ys",
    ],
  ],
  [
    "海南",
    [
      "海口|haikou|hk",
      "三亚|sanya|sy",
      "琼海|qionghai|qh",
      "万宁|wanning|wn",
      "文昌|wenchang|wc",
      "儋州|danzhou|dz",
      "陵水|lingshui|ls",
    ],
  ],
  [
    "湖北",
    [
      "武汉|wuhan|wh",
      "宜昌|yichang|yc",
      "襄阳|xiangyang|xy",
      "荆州|jingzhou|jz",
      "黄石|huangshi|hs",
      "十堰|shiyan|sy",
      "孝感|xiaogan|xg",
      "荆门|jingmen|jm",
      "鄂州|ezhou|ez",
      "黄冈|huanggang|hg",
      "咸宁|xianning|xn",
      "随州|suizhou|sz",
      "恩施|enshi|es|恩施土家族苗族自治州",
    ],
  ],
  [
    "湖南",
    [
      "长沙|changsha|cs",
      "张家界|zhangjiajie|zjj",
      "湘西|xiangxi|xx|湘西土家族苗族自治州",
      "凤凰|fenghuang|fh",
      "株洲|zhuzhou|zz",
      "湘潭|xiangtan|xt",
      "衡阳|hengyang|hy",
      "岳阳|yueyang|yy",
      "常德|changde|cd",
      "益阳|yiyang|yiy",
      "郴州|chenzhou|cz",
      "永州|yongzhou|yz",
      "怀化|huaihua|hh",
      "娄底|loudi|ld",
      "邵阳|shaoyang|sy",
    ],
  ],
  [
    "河南",
    [
      "郑州|zhengzhou|zz",
      "洛阳|luoyang|ly",
      "开封|kaifeng|kf",
      "安阳|anyang|ay",
      "焦作|jiaozuo|jz",
      "南阳|nanyang|ny",
      "许昌|xuchang|xc",
      "平顶山|pingdingshan|pds",
      "新乡|xinxiang|xx",
      "鹤壁|hebi|hb",
      "濮阳|puyang|py",
      "漯河|luohe|lh",
      "三门峡|sanmenxia|smx",
      "商丘|shangqiu|sq",
      "周口|zhoukou|zk",
      "驻马店|zhumadian|zmd",
      "信阳|xinyang|xy",
      "济源|jiyuan|jy",
    ],
  ],
  [
    "河北",
    [
      "石家庄|shijiazhuang|sjz",
      "秦皇岛|qinhuangdao|qhd",
      "承德|chengde|cd",
      "保定|baoding|bd",
      "唐山|tangshan|ts",
      "邯郸|handan|hd",
      "张家口|zhangjiakou|zjk",
      "廊坊|langfang|lf",
      "沧州|cangzhou|cz",
      "衡水|hengshui|hs",
      "邢台|xingtai|xt",
      "正定|zhengding|zd",
    ],
  ],
  [
    "山西",
    [
      "太原|taiyuan|ty",
      "大同|datong|dt",
      "晋中|jinzhong|jz",
      "平遥|pingyao|py",
      "临汾|linfen|lf",
      "运城|yuncheng|yc",
      "晋城|jincheng|jc",
      "长治|changzhi|cz",
      "忻州|xinzhou|xz",
      "阳泉|yangquan|yq",
      "朔州|shuozhou|sz",
      "吕梁|lvliang|ll",
    ],
  ],
  [
    "内蒙古",
    [
      "呼和浩特|huhehaote|hhht",
      "包头|baotou|bt",
      "呼伦贝尔|hulunbeier|hlbe",
      "鄂尔多斯|eerduosi|eeds",
      "赤峰|chifeng|cf",
      "通辽|tongliao|tl",
      "乌兰察布|wulanchabu|wlcb",
      "巴彦淖尔|bayannaoer|byne",
      "乌海|wuhai|wh",
      "满洲里|manzhouli|mzl",
    ],
  ],
  [
    "辽宁",
    [
      "沈阳|shenyang|sy",
      "大连|dalian|dl",
      "丹东|dandong|dd",
      "锦州|jinzhou|jz",
      "营口|yingkou|yk",
      "鞍山|anshan|as",
      "抚顺|fushun|fs",
      "本溪|benxi|bx",
      "辽阳|liaoyang|ly",
      "盘锦|panjin|pj",
      "葫芦岛|huludao|hld",
      "阜新|fuxin|fx",
      "铁岭|tieling|tl",
      "朝阳|chaoyang|cy",
    ],
  ],
  [
    "吉林",
    [
      "长春|changchun|cc",
      "吉林|jilin|jl",
      "延边|yanbian|yb|延边朝鲜族自治州",
      "延吉|yanji|yj",
      "通化|tonghua|th",
      "白山|baishan|bs",
      "四平|siping|sp",
      "辽源|liaoyuan|ly",
      "松原|songyuan|sy",
      "白城|baicheng|bc",
    ],
  ],
  [
    "黑龙江",
    [
      "哈尔滨|haerbin|heb",
      "齐齐哈尔|qiqihaer|qqhe",
      "牡丹江|mudanjiang|mdj",
      "佳木斯|jiamusi|jms",
      "大庆|daqing|dq",
      "伊春|yichun|yc",
      "黑河|heihe|hh",
      "鸡西|jixi|jx",
      "鹤岗|hegang|hg",
      "双鸭山|shuangyashan|sys",
      "七台河|qitaihe|qth",
      "绥化|suihua|sh",
      "漠河|mohe|mh",
    ],
  ],
  [
    "四川",
    [
      "成都|chengdu|cd",
      "乐山|leshan|ls",
      "绵阳|mianyang|my",
      "都江堰|dujiangyan|djy",
      "峨眉山|emeishan|ems",
      "德阳|deyang|dy",
      "宜宾|yibin|yb",
      "泸州|luzhou|lz",
      "南充|nanchong|nc",
      "自贡|zigong|zg",
      "攀枝花|panzhihua|pzh",
      "广元|guangyuan|gy",
      "遂宁|suining|sn",
      "内江|neijiang|nj",
      "眉山|meishan|ms",
      "广安|guangan|ga",
      "达州|dazhou|dz",
      "雅安|yaan|ya",
      "巴中|bazhong|bz",
      "资阳|ziyang|zy",
      "阿坝|aba|ab|阿坝藏族羌族自治州",
      "甘孜|ganzi|gz|甘孜藏族自治州",
      "凉山|liangshan|ls|凉山彝族自治州",
      "西昌|xichang|xc",
      "阆中|langzhong|lzh",
    ],
  ],
  [
    "云南",
    [
      "昆明|kunming|km",
      "大理|dali|dl|大理白族自治州",
      "丽江|lijiang|lj",
      "西双版纳|xishuangbanna|xsbn|西双版纳傣族自治州",
      "景洪|jinghong|jh",
      "香格里拉|xianggelila|xgll|迪庆藏族自治州",
      "腾冲|tengchong|tc",
      "曲靖|qujing|qj",
      "玉溪|yuxi|yx",
      "保山|baoshan|bs",
      "昭通|zhaotong|zt",
      "普洱|puer|pe",
      "临沧|lincang|lc",
      "红河|honghe|hh|红河哈尼族彝族自治州",
      "建水|jianshui|js",
      "弥勒|mile|ml",
      "楚雄|chuxiong|cx|楚雄彝族自治州",
      "文山|wenshan|ws|文山壮族苗族自治州",
      "芒市|mangshi|ms",
    ],
  ],
  [
    "贵州",
    [
      "贵阳|guiyang|gy",
      "遵义|zunyi|zy",
      "安顺|anshun|as",
      "六盘水|liupanshui|lps",
      "毕节|bijie|bj",
      "铜仁|tongren|tr",
      "黔东南|qiandongnan|qdn|黔东南苗族侗族自治州",
      "凯里|kaili|kl",
      "黔南|qiannan|qn|黔南布依族苗族自治州",
      "都匀|duyun|dy",
      "荔波|libo|lb",
      "黔西南|qianxinan|qxn|黔西南布依族苗族自治州",
      "兴义|xingyi|xy",
    ],
  ],
  [
    "陕西",
    [
      "西安|xian|xa",
      "咸阳|xianyang|xy",
      "宝鸡|baoji|bj",
      "渭南|weinan|wn",
      "汉中|hanzhong|hz",
      "延安|yanan|ya",
      "榆林|yulin|yl",
      "安康|ankang|ak",
      "商洛|shangluo|sl",
      "铜川|tongchuan|tc",
    ],
  ],
  [
    "甘肃",
    [
      "兰州|lanzhou|lz",
      "敦煌|dunhuang|dh",
      "天水|tianshui|ts",
      "张掖|zhangye|zy",
      "酒泉|jiuquan|jq",
      "嘉峪关|jiayuguan|jyg",
      "武威|wuwei|ww",
      "白银|baiyin|by",
      "平凉|pingliang|pl",
      "庆阳|qingyang|qy",
      "定西|dingxi|dx",
      "陇南|longnan|ln",
      "甘南|gannan|gn|甘南藏族自治州",
    ],
  ],
  [
    "青海·宁夏",
    [
      "西宁|xining|xn",
      "海东|haidong|hd",
      "海西|haixi|hx|海西蒙古族藏族自治州",
      "格尔木|geermu|gem",
      "银川|yinchuan|yc",
      "中卫|zhongwei|zw",
      "吴忠|wuzhong|wz",
      "石嘴山|shizuishan|szs",
      "固原|guyuan|gy",
    ],
  ],
  [
    "新疆·西藏",
    [
      "乌鲁木齐|wulumuqi|wlmq",
      "喀什|kashi|ks",
      "伊犁|yili|yl|伊犁哈萨克自治州",
      "伊宁|yining|yn",
      "吐鲁番|tulufan|tlf",
      "哈密|hami|hm",
      "阿勒泰|aletai|alt",
      "克拉玛依|kelamayi|klmy",
      "库尔勒|kuerle|kel",
      "阿克苏|akesu|aks",
      "和田|hetian|ht",
      "昌吉|changji|cj|昌吉回族自治州",
      "拉萨|lasa|ls",
      "林芝|linzhi|lz",
      "日喀则|rikaze|rkz",
      "山南|shannan|sn",
    ],
  ],
];

export const CHINA_CITIES: readonly ChinaCityEntry[] = RAW_PROVINCE_CITIES.flatMap(
  ([province, rows]) =>
    rows.map((row) => {
      const [name, pinyin, initials, aliasCsv] = row.split("|");
      const aliases = aliasCsv ? aliasCsv.split(",").filter(Boolean) : undefined;
      return { name, province, pinyin, initials, ...(aliases ? { aliases } : {}) };
    }),
);

export const CHINA_PROVINCE_GROUPS: readonly {
  province: string;
  cities: readonly ChinaCityEntry[];
}[] = RAW_PROVINCE_CITIES.map(([province]) => ({
  province,
  cities: CHINA_CITIES.filter((entry) => entry.province === province),
}));

const EXACT_CITY_LOOKUP = new Map<string, string>();
for (const entry of CHINA_CITIES) {
  EXACT_CITY_LOOKUP.set(entry.name, entry.name);
  EXACT_CITY_LOOKUP.set(`${entry.name}市`, entry.name);
  if (entry.aliases) {
    for (const alias of entry.aliases) {
      EXACT_CITY_LOOKUP.set(alias, entry.name);
    }
  }
}

/**
 * 归一化并白名单校验用户输入的城市名。
 * 支持「成都」「成都市」「大理白族自治州」「香港特别行政区」等常见写法，统一返回标准短名；
 * 不在标准城市字典里的任意字符串一律返回 null。
 */
export function pickStandardCity(input: unknown): string | null {
  if (typeof input !== "string") return null;
  if (/[\u0000-\u001f\u007f]/.test(input)) return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 24) return null;

  const direct = EXACT_CITY_LOOKUP.get(trimmed);
  if (direct) return direct;

  if (trimmed.length >= 3 && trimmed.endsWith("市")) {
    const stripped = trimmed.slice(0, -1);
    const hit = EXACT_CITY_LOOKUP.get(stripped);
    if (hit) return hit;
  }
  return null;
}

/**
 * 按中文名、省份、全拼、拼音首字母搜索城市。
 * 优先级：精选推荐城 → 已预设老城片区城 → 其余全国城市。
 */
export function searchChinaCities(
  query: string,
  options: {
    featuredNames?: readonly string[];
    presetNames?: readonly string[];
    limit?: number;
  } = {},
): ChinaCityEntry[] {
  const q = query.trim().toLowerCase();
  const qNoShi = q.length >= 3 && q.endsWith("市") ? q.slice(0, -1) : q;
  const featuredList = options.featuredNames ?? [];
  const presetList = options.presetNames ?? [];
  const limit = options.limit ?? 36;

  const tierOf = (name: string): number => {
    const fIdx = featuredList.indexOf(name);
    if (fIdx >= 0) return fIdx;
    const pIdx = presetList.indexOf(name);
    if (pIdx >= 0) return 100 + pIdx;
    return 1000;
  };

  if (!q) {
    return [...CHINA_CITIES]
      .sort((a, b) => tierOf(a.name) - tierOf(b.name))
      .slice(0, limit);
  }

  const scored: { entry: ChinaCityEntry; matchRank: number; tier: number }[] = [];
  for (const entry of CHINA_CITIES) {
    let matchRank = -1;
    if (entry.name === qNoShi || entry.initials === qNoShi || entry.pinyin === qNoShi) {
      matchRank = 0;
    } else if (entry.name.startsWith(qNoShi) || entry.initials.startsWith(qNoShi)) {
      matchRank = 1;
    } else if (entry.pinyin.startsWith(qNoShi)) {
      matchRank = 2;
    } else if (
      entry.name.includes(qNoShi) ||
      entry.province.toLowerCase().includes(qNoShi) ||
      entry.aliases?.some((alias) => alias.includes(qNoShi))
    ) {
      matchRank = 3;
    }
    if (matchRank >= 0) {
      scored.push({ entry, matchRank, tier: tierOf(entry.name) });
    }
  }

  scored.sort((a, b) => a.matchRank - b.matchRank || a.tier - b.tier);
  return scored.slice(0, limit).map((item) => item.entry);
}

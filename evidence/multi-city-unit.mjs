/**
 * 全国多城市开放：标准城市字典白名单、无手写区县表的行政区比对、最密步行聚簇自动定起点离线单测。
 * 跑法：node --import ./evidence/register-alias.mjs evidence/multi-city-unit.mjs
 */
import assert from "node:assert/strict";
import {
  CHINA_CITIES,
  pickStandardCity,
  searchChinaCities,
} from "../src/lib/china-cities.ts";
import {
  compareDistricts,
  extractAdminDistrict,
  fallbackClusterStart,
  findWalkableCluster,
  pickAutoStartFromAroundPois,
} from "../src/lib/city-auto-start.ts";
import {
  DISCOVER_CHOICE_CATEGORIES,
  emptyDiscoveryMessage,
  FLYAI_POI_CATEGORIES,
  nextDiscoveryFallbackCategory,
  pickCity,
  shouldSupplementDiscovery,
  SUPPORTED_CITIES,
} from "../src/lib/discovery.ts";
import { haversineMeters } from "../src/lib/geo.ts";
import {
  cityConfigOf,
  HOME_CITIES,
  isPresetCity,
  PRESET_CITIES,
} from "../src/lib/verification.ts";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

check("全国标准城市字典覆盖 300+ 座城市，包含全部 17 座预设城与主流旅游城市", () => {
  assert.ok(CHINA_CITIES.length >= 300, `期望 >=300 城，实际 ${CHINA_CITIES.length}`);
  assert.ok(SUPPORTED_CITIES.length >= CHINA_CITIES.length);
  for (const preset of PRESET_CITIES) {
    assert.equal(pickCity(preset), preset, `预设城市 ${preset} 应被支持`);
  }
  for (const sample of ["北京", "上海", "重庆", "成都", "厦门", "洛阳", "大理", "景德镇", "桂林", "哈尔滨", "拉萨", "敦煌", "香港", "澳门", "台北"]) {
    assert.equal(pickCity(sample), sample, `全国城市 ${sample} 应被支持`);
  }
});

check("pickCity 支持「市」后缀与自治州/特别行政区全称归一化，并拦截非法输入", () => {
  assert.equal(pickCity("成都市"), "成都");
  assert.equal(pickCity("  济南市 "), "济南");
  assert.equal(pickCity("乌鲁木齐市"), "乌鲁木齐");
  assert.equal(pickStandardCity("大理白族自治州"), "大理");
  assert.equal(pickStandardCity("香港特别行政区"), "香港");

  for (const invalid of ["", "   ", "火星", "Tokyo", "成都;ls", "济南\n", 123, null, undefined, {}]) {
    assert.equal(pickCity(invalid), null, `非法输入 ${JSON.stringify(invalid)} 必须被拒绝`);
  }
});

check("searchChinaCities 支持中文、拼音、首字母与省份搜索，且推荐城优先", () => {
  const byInitial = searchChinaCities("jdz");
  assert.equal(byInitial[0]?.name, "景德镇");

  const byPinyin = searchChinaCities("xiamen");
  assert.equal(byPinyin[0]?.name, "厦门");

  const byProvince = searchChinaCities("云南", { limit: 30 }).map((c) => c.name);
  assert.ok(byProvince.includes("昆明") && byProvince.includes("大理") && byProvince.includes("丽江"));

  const defaultTop = searchChinaCities("", {
    featuredNames: HOME_CITIES,
    presetNames: PRESET_CITIES,
    limit: 5,
  });
  assert.equal(defaultTop[0]?.name, HOME_CITIES[0]);
});

check("cityConfigOf 对非预设城市返回动态配置而非回退济南，预设城保持原配置", () => {
  assert.equal(isPresetCity("济南"), true);
  assert.equal(cityConfigOf("济南").districtName, "历下古城");
  assert.ok(cityConfigOf("济南").start);

  assert.equal(isPresetCity("成都"), false);
  const cd = cityConfigOf("成都");
  assert.equal(cd.name, "成都");
  assert.equal(cd.districtName, "成都核心漫游区");
  assert.equal(cd.startKeyword, "");
  assert.deepEqual(cd.districts, []);
});

check("compareDistricts 无需手写区县表即可比对任意城市行政区，且不把景区/街区误判为区县", () => {
  const agree = compareDistricts("四川省成都市青羊区宽窄巷子27号", "青羊区");
  assert.equal(agree.agrees, true);
  assert.equal(agree.flyaiDistrict, "青羊区");

  const conflict = compareDistricts("四川省成都市武侯区武侯祠大街231号", "青羊区");
  assert.equal(conflict.agrees, false);
  assert.equal(conflict.flyaiDistrict, "武侯区");

  // 街区、风景名胜区、小区不应被当成行政区误报冲突
  assert.equal(extractAdminDistrict("百花洲历史文化街区8号"), null);
  assert.equal(extractAdminDistrict("西湖风景名胜区孤山路31号"), null);
  assert.equal(compareDistricts("百花洲历史文化街区8号", "历下区").agrees, null);

  // 工业园区 / 新区简称兼容 + 「市中区 / 市南区」首字带「市」不误切
  assert.equal(compareDistricts("江苏省苏州市工业园区星港街", "苏州工业园区").agrees, true);
  assert.equal(compareDistricts("天津市滨海新区塘沽外滩", "滨海新区").agrees, true);
  assert.equal(extractAdminDistrict("山东省济南市市中区经四路"), "市中区");
  assert.equal(extractAdminDistrict("市南区中山路1号"), "市南区");
});

check("findWalkableCluster 自动锁定城市里最密集的步行核心簇，忽略远郊孤立点", () => {
  // 模拟成都：4 个集中在青羊区（相距 400~900m），另 2 个远在 15km+ 之外
  const candidates = [
    { id: "far-1", name: "青城山后山", position: { lat: 30.91, lng: 103.56 }, status: "matched", adname: "都江堰市" },
    { id: "core-1", name: "宽窄巷子", position: { lat: 30.6698, lng: 104.0535 }, status: "matched", adname: "青羊区" },
    { id: "core-2", name: "人民公园", position: { lat: 30.6652, lng: 104.0568 }, status: "matched", adname: "青羊区" },
    { id: "core-3", name: "琴台故径", position: { lat: 30.6669, lng: 104.0488 }, status: "matched", adname: "青羊区" },
    { id: "core-4", name: "青羊宫", position: { lat: 30.6638, lng: 104.0442 }, status: "matched", adname: "青羊区" },
    { id: "far-2", name: "洛带古镇", position: { lat: 30.638, lng: 104.324 }, status: "matched", adname: "龙泉驿区" },
  ];

  const cluster = findWalkableCluster(candidates);
  assert.ok(cluster);
  assert.equal(cluster.coreCount, 4);
  assert.equal(cluster.dispersed, false);
  assert.equal(cluster.dominantAdname, "青羊区");
  assert.ok(cluster.districtLabel.startsWith("青羊区·"));
  assert.ok(!cluster.members.some((m) => m.id.startsWith("far-")));
});

check("pickAutoStartFromAroundPois 优先选地铁/公园集合点并保持 >=60m 间距，fallback 兜底不产生 0m 自走", () => {
  const candidates = [
    { id: "c1", name: "宽窄巷子", position: { lat: 30.6698, lng: 104.0535 }, status: "matched", adname: "青羊区", amapId: "a1", address: "宽窄巷子" },
    { id: "c2", name: "人民公园", position: { lat: 30.6652, lng: 104.0568 }, status: "matched", adname: "青羊区", amapId: "a2", address: "祠堂街" },
    { id: "c3", name: "琴台故径", position: { lat: 30.6669, lng: 104.0488 }, status: "matched", adname: "青羊区", amapId: "a3", address: "琴台路" },
  ];
  const cluster = findWalkableCluster(candidates);
  assert.ok(cluster);
  const stopPositions = candidates.map((c) => c.position);

  const aroundPois = [
    // 与 c1 完全同坐标的点应被排除，避免 0 米路线
    { id: "same", name: "宽窄巷子东广场", position: { lat: 30.6698, lng: 104.0535 }, address: null, adname: "青羊区", typecode: "110105", opentime: null, rating: null },
    // 行政办公点应被排除
    { id: "gov", name: "少城街道办事处", position: { lat: 30.6675, lng: 104.053 }, address: null, adname: "青羊区", typecode: "130100", opentime: null, rating: null },
    // 距离合适（约 250m）的地铁站应被优先选中
    { id: "metro", name: "通惠门(地铁站)", position: { lat: 30.6682, lng: 104.0508 }, address: "2号线", adname: "青羊区", typecode: "150500", opentime: null, rating: null },
  ];

  const picked = pickAutoStartFromAroundPois(aroundPois, cluster, stopPositions, "成都");
  assert.ok(picked);
  assert.equal(picked.name, "通惠门(地铁站)");
  for (const pos of stopPositions) {
    assert.ok(haversineMeters(picked.position, pos) >= 60);
  }

  // 3 站且无周边 POI 时，fallback 保留全部 3 站且起点与各站不重合
  const fb3 = fallbackClusterStart(cluster, candidates, "成都");
  assert.equal(fb3.excludedStopId, null);
  for (const pos of stopPositions) {
    assert.ok(haversineMeters(fb3.start.position, pos) >= 60);
  }

  // 4 站且无周边 POI 时，fallback 升格锚点为集合点并排除该站避免重复
  const candidates4 = [
    ...candidates,
    { id: "c4", name: "青羊宫", position: { lat: 30.6638, lng: 104.0442 }, status: "matched", adname: "青羊区", amapId: "a4", address: "一环路" },
  ];
  const cluster4 = findWalkableCluster(candidates4);
  assert.ok(cluster4);
  const fb4 = fallbackClusterStart(cluster4, candidates4, "成都");
  assert.equal(fb4.excludedStopId, cluster4.anchor.id);
});

check("九类白名单分层：界面仍三类，六个慢游兜底层不含高刺激类别", () => {
  assert.equal(FLYAI_POI_CATEGORIES.length, 9);
  assert.deepEqual(DISCOVER_CHOICE_CATEGORIES, ["自然风光", "文创街区", "城市观光"]);
  for (const category of ["公园乐园", "博物馆", "园林花园", "宗教场所", "地标建筑", "历史古迹"]) {
    assert.ok(FLYAI_POI_CATEGORIES.includes(category));
    assert.ok(!DISCOVER_CHOICE_CATEGORIES.includes(category));
  }
  for (const excluded of ["主题乐园", "水上乐园", "市集", "户外活动", "酒吧街", "夜市"]) {
    assert.ok(!FLYAI_POI_CATEGORIES.includes(excluded));
  }
});

check("默认两类为空后优先公园和博物馆，出现候选或九类查完即停止", () => {
  const initial = ["自然风光", "文创街区"];
  assert.equal(nextDiscoveryFallbackCategory(initial), "公园乐园");
  assert.equal(nextDiscoveryFallbackCategory([...initial, "公园乐园"]), "博物馆");
  assert.equal(nextDiscoveryFallbackCategory(FLYAI_POI_CATEGORIES), null);
});

check("自动补查只处理空候选，已有候选后的路线失败和外部故障不扩大调用", () => {
  const report = (overrides = {}) => ({
    ok: false,
    error: "飞猪返回成功但 itemList 为空",
    insufficiency: null,
    routableCount: 0,
    flyaiProofs: [{ exitCode: 0, stdoutBytes: 64 }],
    amap: { failedCalls: 0, log: [] },
    ...overrides,
  });

  assert.equal(shouldSupplementDiscovery(report()), true, "飞猪空候选应补查");
  assert.equal(
    shouldSupplementDiscovery(report({
      error: null,
      insufficiency: "8 公里步行圈内不足 3 站",
      routableCount: 3,
      amap: { failedCalls: 0, log: [{}] },
    })),
    false,
    "已有候选但路线不成立时不继续扩类",
  );
  assert.equal(shouldSupplementDiscovery(report({ ok: true })), false, "已成功就停止");
  assert.equal(
    shouldSupplementDiscovery(report({ flyaiProofs: [], error: "缺少 FLYAI_API_KEY" })),
    false,
    "凭证缺失不补查",
  );
  assert.equal(
    shouldSupplementDiscovery(report({ amap: { failedCalls: 3, log: [{}, {}, {}] } })),
    false,
    "高德整体故障不继续购买候选",
  );
  assert.equal(
    shouldSupplementDiscovery(report({
      error: "MCP HTTP 429: Rate limit exceeded",
      flyaiProofs: [{ exitCode: 1, stdoutBytes: 0 }],
    })),
    false,
    "飞猪限流或 CLI 异常立即停止",
  );
});

check("九类均为空时返回面向用户的明确提示，不罗列九条 CLI 错误", () => {
  const message = emptyDiscoveryMessage("测试城", FLYAI_POI_CATEGORIES);
  assert.ok(message.includes("暂时没有查到测试城适合慢游的可用景点"));
  assert.ok(message.includes("公园乐园"));
  assert.ok(message.includes("稍后重试"));
});

console.log(`ALL ${passed} multi-city checks passed.`);

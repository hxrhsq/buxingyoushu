"use client";

import { useMemo, useState } from "react";
import {
  CHINA_CITIES,
  CHINA_PROVINCE_GROUPS,
  searchChinaCities,
} from "@/lib/china-cities";
import { pickCity } from "@/lib/discovery";
import {
  CITY_CONFIGS,
  HOME_CITIES,
  PRESET_CITIES,
  isPresetCity,
} from "@/lib/verification";

export function CityPicker({
  city,
  onSelectCity,
}: {
  city: string;
  onSelectCity: (nextCity: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeProvince, setActiveProvince] = useState<string>(
    CHINA_PROVINCE_GROUPS[0]?.province ?? "直辖市·港澳台",
  );

  const isFeatured = (HOME_CITIES as readonly string[]).includes(city);
  const morePresetCities = useMemo(
    () => PRESET_CITIES.filter((name) => !(HOME_CITIES as readonly string[]).includes(name)),
    [],
  );

  const searchResults = useMemo(() => {
    if (!query.trim()) return [];
    return searchChinaCities(query, {
      featuredNames: HOME_CITIES,
      presetNames: PRESET_CITIES,
      limit: 30,
    });
  }, [query]);

  const provinceGroup = useMemo(
    () =>
      CHINA_PROVINCE_GROUPS.find((group) => group.province === activeProvince) ??
      CHINA_PROVINCE_GROUPS[0],
    [activeProvince],
  );

  function choose(nextCity: string) {
    setOpen(false);
    setQuery("");
    if (nextCity !== city) {
      onSelectCity(nextCity);
    }
  }

  return (
    <div className="mx-auto mt-2 w-full max-w-md text-left">
      <div className="flex flex-wrap items-center justify-center gap-2">
        {!isFeatured && (
          <span
            data-testid="active-extra-city-pill"
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-700 px-3 py-1 text-xs font-semibold text-white"
          >
            <span>当前城市：{city}</span>
            <span className="rounded bg-white/20 px-1.5 py-px text-[10px] font-normal">
              {isPresetCity(city) ? "预设老城" : "自动寻簇"}
            </span>
          </span>
        )}
        <button
          type="button"
          data-testid="more-cities-btn"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-3 py-1 text-xs font-medium text-brand-700 transition hover:border-brand-600/50 hover:bg-card"
        >
          <span>{open ? "收起城市列表" : `更多城市（全国 ${CHINA_CITIES.length} 城）`}</span>
          <span aria-hidden>{open ? "▴" : "▾"}</span>
        </button>
      </div>

      {open && (
        <div
          data-testid="city-picker-panel"
          className="mt-2.5 rounded-2xl border border-line bg-paper p-3 shadow-card"
        >
          <div className="flex items-center gap-2">
            <input
              type="search"
              data-testid="city-search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const exact = pickCity(query);
                  if (exact) {
                    choose(exact);
                  } else if (searchResults[0]) {
                    choose(searchResults[0].name);
                  }
                }
              }}
              placeholder="搜城市 / 省份 / 拼音首字母（如 成都、厦门、cd、xm）"
              aria-label="搜索全国城市"
              className="w-full rounded-xl border border-line bg-card px-3 py-2 text-xs text-ink-900 outline-none focus:border-brand-700"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="shrink-0 rounded-lg px-2 py-1.5 text-[11px] text-ink-500 hover:bg-card"
              >
                清空
              </button>
            )}
          </div>

          {query.trim() ? (
            <div className="mt-2.5">
              {searchResults.length === 0 ? (
                <p className="px-1 py-2 text-[11px] text-ink-500">
                  未找到匹配「{query.trim()}」的标准城市，请尝试输入地级市或常见旅游城名称（如成都、大理、洛阳）。
                </p>
              ) : (
                <div className="flex max-h-52 flex-wrap gap-1.5 overflow-y-auto py-0.5">
                  {searchResults.map((item) => {
                    const active = item.name === city;
                    const preset = isPresetCity(item.name);
                    return (
                      <button
                        key={`${item.province}-${item.name}`}
                        type="button"
                        onClick={() => choose(item.name)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                          active
                            ? "border-brand-700 bg-brand-700 font-semibold text-white"
                            : "border-line bg-card text-ink-800 hover:border-brand-600/50"
                        }`}
                      >
                        <span>{item.name}</span>
                        <span
                          className={`text-[10px] ${
                            active ? "text-white/80" : preset ? "text-brand-600" : "text-ink-400"
                          }`}
                        >
                          {preset ? CITY_CONFIGS[item.name].districtName : item.province}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div>
                <p className="text-[11px] font-semibold text-ink-700">
                  已预设老城漫游片区（{PRESET_CITIES.length} 城 · 含推荐默认起点）
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[...HOME_CITIES, ...morePresetCities].map((name) => {
                    const active = name === city;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => choose(name)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition ${
                          active
                            ? "border-brand-700 bg-brand-700 font-semibold text-white"
                            : "border-line bg-card text-ink-800 hover:border-brand-600/50"
                        }`}
                      >
                        <span>{name}</span>
                        <span className={`text-[10px] ${active ? "text-white/80" : "text-ink-400"}`}>
                          {CITY_CONFIGS[name].districtName}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-line pt-2.5">
                <p className="text-[11px] font-semibold text-ink-700">
                  按省份自选全国城市（实时核验 · 自动定位景点密集片区）
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {CHINA_PROVINCE_GROUPS.map((group) => {
                    const selected = group.province === provinceGroup?.province;
                    return (
                      <button
                        key={group.province}
                        type="button"
                        onClick={() => setActiveProvince(group.province)}
                        className={`rounded-md px-2 py-1 text-[11px] transition ${
                          selected
                            ? "bg-brand-600/15 font-semibold text-brand-700"
                            : "text-ink-500 hover:bg-card"
                        }`}
                      >
                        {group.province}
                      </button>
                    );
                  })}
                </div>
                {provinceGroup && (
                  <div className="mt-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-line bg-card p-2">
                    {provinceGroup.cities.map((entry) => {
                      const active = entry.name === city;
                      return (
                        <button
                          key={entry.name}
                          type="button"
                          onClick={() => choose(entry.name)}
                          className={`rounded-lg px-2.5 py-1 text-xs transition ${
                            active
                              ? "bg-brand-700 font-semibold text-white"
                              : "bg-paper text-ink-800 hover:bg-brand-50"
                          }`}
                        >
                          {entry.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

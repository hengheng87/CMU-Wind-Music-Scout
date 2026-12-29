"""Offline-seeded multilingual alias dictionary + optional Gemini enrichment.

Default mode requires zero network and zero API keys.
Optional `--use-gemini` reads ONLY `os.environ.get("GEMINI_API_KEY")`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from typing import Any

from sync.common import DATA_DIR, RAW_DIR, normalize_key, normalize_text, read_json, utc_now_iso, write_json

ALIASES_CACHE_PATH = DATA_DIR / "aliases_cache.json"

# Built-in wind-band multilingual alias groups (Chinese / English / Japanese)
SEEDED_ALIAS_GROUPS: list[list[str]] = [
    ["マードックからの最後の手紙", "來自莫道克的最後一封信", "The Last Letter from Murdoch", "Murdoch", "樽屋雅徳"],
    ["千と千尋の神隠し", "神隱少女", "Spirited Away", "千與千尋"],
    ["もののけ姫", "魔法公主", "Princess Mononoke"],
    ["となりのトトロ", "龍貓", "My Neighbor Totoro", "Totoro"],
    ["魔女の宅急便", "魔女宅急便", "Kiki's Delivery Service", "Kiki"],
    ["風の谷のナウシカ", "風之谷", "Nausicaa of the Valley of the Wind", "Nausicaa"],
    ["天空の城ラピュタ", "天空之城", "Laputa", "Castle in the Sky"],
    ["ハウルの動く城", "霍爾的移動城堡", "Howl's Moving Castle", "人生のメリーゴーランド", "Merry-Go-Round of Life"],
    ["崖の上のポニョ", "崖上的波妞", "Ponyo"],
    ["菊次郎の夏", "菊次郎的夏天", "Summer", "久石讓"],
    ["紅の豚", "紅豬", "Porco Rosso"],
    ["もののけ姫メドレー", "魔法公主組曲", "Princess Mononoke Medley"],
    ["宝島", "寶島", "Takarajima", "Treasure Island", "T-SQUARE", "和泉宏隆"],
    ["エル・クンバンチェロ", "El Cumbanchero", "曼波"],
    ["アルヴァマー序曲", "Alvamar Overture", "阿爾瓦瑪序曲"],
    ["春の猟犬", "春之獵犬", "The Hounds of Spring", "Alfred Reed"],
    ["エルサの行進", "艾爾莎的婚禮遊行", "Elsa's Procession to the Cathedral"],
    ["ダンソン第2番", "Danzon No. 2", "Danzón No. 2", "丹頌第二號"],
    ["祝典序曲", "Festive Overture", "節慶序曲", "Shostakovich"],
    ["火星", "木星", "Jupiter", "The Planets", "行星組曲"],
    ["新世界より", "新世界交響曲", "From the New World", "Dvorak"],
    ["銀河鉄道999", "銀河鐵道999", "Galaxy Express 999"],
    ["残酷な天使のテーゼ", "殘酷天使的行動綱領", "A Cruel Angel's Thesis", "Evangelion", "EVA"],
    ["ルパン三世", "魯邦三世", "Lupin III", "Lupin the Third"],
    ["名探偵コナン", "名偵探柯南", "Detective Conan"],
    ["おどるポンポコリン", "おどるポこりん", "櫻桃小丸子", "Dancing Pompokolin"],
    ["ケロッ!とマーチ", "Keroro軍曹進行曲", "Sgt. Frog March"],
    ["サウンド・オブ・ミュージック", "サワンド・オブ・ミュージック", "真善美", "The Sound of Music"],
    ["星条旗よ永遠なれ", "星條旗永不落", "The Stars and Stripes Forever", "Sousa"],
    ["ワシントン・ポスト", "華盛頓郵報進行曲", "The Washington Post"],
    ["シンドラーのリスト", "辛德勒的名單", "Schindler's List"],
    ["ウエスト・サイド・ストーリー", "西城故事", "West Side Story"],
    ["レ・ミゼラブル", "悲慘世界", "Les Miserables", "Les Misérables"],
    ["オペラ座の怪人", "歌劇魅影", "The Phantom of the Opera"],
    ["パイレーツ・オブ・カリビアン", "神鬼奇航", "Pirates of the Caribbean"],
    ["美女と野獣", "美女與野獸", "Beauty and the Beast"],
    ["リトル・マーメイド", "小美人魚", "The Little Mermaid"],
    ["アラジン", "阿拉丁", "Aladdin"],
    ["ライオン・キング", "獅子王", "The Lion King"],
    ["アナと雪の女王", "冰雪奇緣", "Frozen", "Let It Go"],
    ["グレイテスト・ショーマン", "大娛樂家", "The Greatest Showman"],
    ["ラプソディ・イン・ブルー", "藍色狂想曲", "Rhapsody in Blue"],
    ["ボヘミアン・ラプソディ", "波西米亞狂想曲", "Bohemian Rhapsody", "Queen"],
    ["ウィー・アー・ザ・ワールド", "四海一家", "We Are the World"],
    ["ディープ・パープル・メドレー", "深紫樂團組曲", "Deep Purple Medley"],
    ["シング・シング・シング", "Sing, Sing, Sing", "搖擺樂"],
    ["イン・ザ・ムード", "In the Mood", "情緒高昂"],
    ["76本のトロンボーン", "76支長號", "76 Trombones"],
    ["カンタベリー・コラール", "坎特伯雷聖詠", "Canterbury Chorale"],
    ["ガリバー旅行記", "格列佛遊記", "Gulliver's Travels"],
    ["神々の運命", "眾神的命運", "Fate of the Gods"],
    ["火の女神", "火之女神", "Goddess of Fire"],
    ["激流の中へ", "Into the Raging River", "怒濤之中"],
    ["春の喜びの中へ", "Into the Joy of Spring", "春之喜悅"],
    ["地平線の彼方", "地平線的彼端", "Beyond The Horizon", "ビヨンド・ザ・ホライズン"],
    ["イギリス民謡組曲", "英國民謠組曲", "English Folk Song Suite"],
    ["日本民謡組曲", "日本民謠組曲", "Japanese Folk Song Suite"],
    ["主よ、人の望みの喜びよ", "Jesu, Joy of Man's Desiring", "耶穌，世人仰望的喜悅"],
    ["スペイン奇想曲", "西班牙隨想曲", "Capriccio Espagnol"],
    ["バッカナール", "酒神之舞", "Danse Bacchanale"],
    ["クリスマス・フェスティバル", "聖誕節慶", "A Christmas Festival"],
    ["望春風", "Bong Chun Hong", "Spring Breeze"],
    ["乾杯", "Kanpai", "長渕剛"],
    ["豐年祭", "丰年祭", "Harvest Festival", "許雙亮"],
    ["月亮代表我的心", "The Moon Represents My Heart"],
    ["菊花台", "Chrysanthemum Terrace", "周杰倫"],
    ["紅蓮華", "Gurenge", "鬼滅之刃", "Demon Slayer", "LiSA"],
    ["夜に駆ける", "向夜晚奔去", "Racing into the Night", "YOASOBI"],
    ["アイドル", "Idol", "我推的孩子", "YOASOBI"],
    ["米津玄師", "Lemon", "檸檬"],
    ["打上花火", "高空煙火", "Fireworks"],
    ["千本桜", "千本櫻", "Senbonzakura"],
    ["情熱大陸", "熱情大陸", "Jounetsu Tairiku", "葉加瀬太郎"],
    ["愛にできることはまだあるかい", "愛能做的還有什麼", "天氣之子", "Weathering with You"],
    ["前前前世", "Zenzenzense", "你的名字", "Your Name", "君の名は。"],
    ["スパークル", "Sparkle", "火花", "你的名字"],
    ["青と夏", "青與夏", "Ao to Natsu", "Mrs. GREEN APPLE"],
    ["海の見える街", "看得見海的街道", "A Town with an Ocean View"],
    ["君をのせて", "伴隨著你", "Carrying You", "天空之城"],
    ["ジャパニーズ・グラフィティ", "日本風情畫", "Japanese Graffiti", "ジァパニーズ．グラフィティー"],
    ["アメリカン・グラフィティ", "美國風情畫", "American Graffiti", "アメリカン．グラフィティー"],
    ["風紋", "Fumon", "保科洋"],
    ["復興", "Fukkou", "保科洋"],
    ["七夕", "Tanabata", "酒井格", "The Seventh Night of July"],
    ["オリエント急行", "東方快車", "Orient Express", "Philip Sparke"],
    ["アヴェ・マリア", "Ave Maria", "聖母頌"],
    ["ボレロ", "Bolero", "波麗露", "Ravel"],
    ["カルメン", "Carmen", "卡門組曲", "Bizet"],
    ["白鳥の湖", "天鵝湖", "Swan Lake", "Tchaikovsky"],
    ["くるみ割り人形", "胡桃鉗", "The Nutcracker"],
    ["展覧会の絵", "展覽會之畫", "Pictures at an Exhibition", "Mussorgsky"],
    ["威風堂々", "威風凜凜進行曲", "Pomp and Circumstance", "Elgar"],
    ["ラデツキー行進曲", "拉德茨基進行曲", "Radetzky March", "Strauss"],
    ["カントリー・ロード", "鄉村路", "Take Me Home, Country Roads", "心之谷"],
    ["風になる", "幻化成風", "Kaze ni Naru", "貓的報恩"],
    ["世界に一つだけの花", "世界上唯一的花", "SMAP"],
    ["涙そうそう", "淚光閃閃", "Nada Sou Sou"],
    ["ふるさと", "故鄉", "Furusato"],
    ["宇宙戦艦ヤマト", "宇宙戰艦大和號", "Space Battleship Yamato"],
    ["ドラえもん", "哆啦A夢", "Doraemon"],
    ["アンパンマン", "麵包超人", "Anpanman"],
    ["となりのトトロ・メドレー", "龍貓組曲", "Totoro Medley"],
    ["魔女の宅急便コレクション", "魔女宅急便精選", "Kiki Collection"],
    ["久石譲", "久石讓", "Joe Hisaishi"],
    ["真島俊夫", "Toshio Mashima"],
    ["岩井直溥", "Naohiro Iwai"],
    ["八木澤教司", "Satoshi Yagisawa"],
    ["保科洋", "Hiroshi Hoshina"],
    ["天野正道", "Masamicz Amano"],
    ["星出尚志", "Takashi Hoshide"],
    ["山里佐和子", "Sawako Yamazato"],
    ["樽屋雅徳", "Masanori Taruya"],
    ["高橋宏樹", "Hiroki Takahashi"],
    ["福田洋介", "Yosuke Fukuda"],
    ["清水大輔", "Daisuke Shimizu"],
    ["後藤洋", "Yo Goto"],
    ["海上鋼琴師", "The Legend of 1900"],
    ["哈利波特", "Harry Potter", "ハリー・ポッター"],
    ["星際大戰", "Star Wars", "スター・ウォーズ"],
    ["侏羅紀公園", "Jurassic Park", "ジュラシック・パーク"],
    ["印第安納瓊斯", "Indiana Jones"],
    ["超人特攻隊", "The Incredibles"],
    ["瓦力", "WALL-E"],
    ["玩具總動員", "Toy Story", "トイ・ストーリー"],
    ["怪獸電力公司", "Monsters, Inc."],
    ["可可夜總會", "Coco"],
    ["動物方城市", "Zootopia"],
    ["無敵破壞王", "Wreck-It Ralph"],
    ["灌籃高手", "Slam Dunk", "スラムダンク"],
    ["進擊的巨人", "Attack on Titan", "進撃の巨人"],
    ["航海王", "海賊王", "One Piece", "ワンピース"],
    ["七龍珠", "Dragon Ball", "ドラゴンボール"],
    ["精靈寶可夢", "神奇寶貝", "Pokemon", "ポケモン"],
    ["宮崎駿", "吉卜力", "Studio Ghibli", "ジブリ"],
    ["迪士尼", "Disney", "ディズニー"],
]

_PAREN_EXTRACT_RE = re.compile(r"[「『（(]([^」』）)]{2,40})[」』）)]")


def _extract_sheet_aliases() -> list[list[str]]:
    """Extract lightweight alias pairs from master catalog spreadsheet titles."""
    master_path = RAW_DIR / "管樂藏譜1141113.xlsx"
    if not master_path.exists():
        return []
    try:
        import openpyxl
    except ImportError:
        return []

    groups: list[list[str]] = []
    wb = openpyxl.load_workbook(master_path, read_only=True, data_only=True)
    try:
        for sname in wb.sheetnames:
            ws = wb[sname]
            for row in ws.iter_rows(min_row=2, values_only=True):
                if not row or len(row) < 2 or not row[1]:
                    continue
                title = str(row[1]).strip()
                if len(title) < 2:
                    continue
                subs = [m.group(1).strip() for m in _PAREN_EXTRACT_RE.finditer(title)]
                base = _PAREN_EXTRACT_RE.sub(" ", title).strip(" -–—_「」『』()（）")
                terms = [title]
                if base and base != title and len(base) >= 2:
                    terms.append(base)
                for s in subs:
                    if s and s not in terms and len(s) >= 2:
                        terms.append(s)
                if len(terms) > 1:
                    groups.append(terms)
    finally:
        wb.close()
    return groups


def _merge_alias_groups(groups: list[list[str]]) -> dict[str, list[str]]:
    """Build normalized-key -> sorted deduplicated alias list using union-find."""
    parent: dict[str, str] = {}
    canonical_display: dict[str, str] = {}

    def find(x: str) -> str:
        while parent.get(x, x) != x:
            parent[x] = parent.get(parent[x], parent[x])
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for grp in groups:
        cleaned = [str(t).strip() for t in grp if t and str(t).strip()]
        if len(cleaned) < 2:
            continue
        keys = []
        for term in cleaned:
            k = normalize_key(term)
            if not k:
                continue
            parent.setdefault(k, k)
            canonical_display.setdefault(k, term)
            keys.append(k)
        for k in keys[1:]:
            union(keys[0], k)

    clusters: dict[str, list[str]] = {}
    for k, disp in canonical_display.items():
        root = find(k)
        clusters.setdefault(root, [])
        if disp not in clusters[root]:
            clusters[root].append(disp)

    result: dict[str, list[str]] = {}
    for terms in clusters.values():
        if len(terms) < 2:
            continue
        for t in terms:
            k = normalize_key(t)
            if not k:
                continue
            others = [x for x in terms if normalize_key(x) != k]
            if others:
                existing = result.setdefault(k, [])
                for o in others:
                    if o not in existing:
                        existing.append(o)
    return result


def lookup_aliases(text: str, alias_map: dict[str, list[str]]) -> list[str]:
    """Return aliases matching either full normalized title or substring of seeded keys."""
    if not text or not alias_map:
        return []
    found: list[str] = []
    seen_keys: set[str] = {normalize_key(text)}

    full_key = normalize_key(text)
    if full_key in alias_map:
        for a in alias_map[full_key]:
            ak = normalize_key(a)
            if ak and ak not in seen_keys:
                found.append(a)
                seen_keys.add(ak)

    norm = normalize_text(text)
    norm_compact = norm.replace(" ", "")
    for k, values in alias_map.items():
        # Match substring only when key is specific enough (>= 3 CJK chars or >= 6 latin chars)
        has_cjk = any("\u3040" <= ch <= "\u9fff" for ch in k)
        min_len = 2 if has_cjk else 6
        if len(k) < min_len:
            continue
        if k in norm_compact:
            for a in values:
                ak = normalize_key(a)
                if ak and ak not in seen_keys:
                    found.append(a)
                    seen_keys.add(ak)
    return found[:12]


def enrich_with_gemini(titles: list[str], existing_groups: list[list[str]]) -> list[list[str]]:
    """Optional Gemini enrichment using ONLY GEMINI_API_KEY env var."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("[ai_aliases] GEMINI_API_KEY not set; keeping offline-seeded cache.", flush=True)
        return existing_groups

    try:
        from google import genai
    except ImportError:
        print("[ai_aliases] google-genai not installed; skipping Gemini enrichment.", flush=True)
        return existing_groups

    sample = sorted({t.strip() for t in titles if t and len(t.strip()) >= 2})[:60]
    if not sample:
        return existing_groups

    client = genai.Client(api_key=api_key)
    prompt = (
        "你是管樂譜務助理。請針對下列管樂曲名，回傳 JSON 陣列，"
        "每個元素為該曲的同義別名陣列 [原曲名, 中文常見譯名, 英文或日文原名]；"
        "不確定的曲目請略過，不要編造。僅輸出 JSON。\n\n"
        + "\n".join(f"- {t}" for t in sample)
    )
    resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
    raw = (resp.text or "").strip()
    raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.I)
    parsed = json.loads(raw)
    if isinstance(parsed, list):
        added = [g for g in parsed if isinstance(g, list) and len(g) >= 2]
        print(f"[ai_aliases] Gemini returned {len(added)} alias groups.", flush=True)
        return existing_groups + added
    return existing_groups


def build_alias_cache(*, use_gemini: bool = False, extra_titles: list[str] | None = None) -> dict[str, Any]:
    groups = list(SEEDED_ALIAS_GROUPS) + _extract_sheet_aliases()
    mode = "offline-seeded"
    if use_gemini and os.environ.get("GEMINI_API_KEY", "").strip():
        groups = enrich_with_gemini(extra_titles or [], groups)
        mode = "gemini-enriched"

    alias_map = _merge_alias_groups(groups)
    payload = {
        "version": "11.0",
        "generatedAt": utc_now_iso(),
        "mode": mode,
        "groupCount": len(SEEDED_ALIAS_GROUPS),
        "entryCount": len(alias_map),
        "aliases": alias_map,
    }
    write_json(ALIASES_CACHE_PATH, payload)
    print(f"[ai_aliases] Wrote {ALIASES_CACHE_PATH} ({len(alias_map)} keys, mode={mode})", flush=True)
    return payload


def load_alias_map() -> tuple[dict[str, list[str]], str]:
    data = read_json(ALIASES_CACHE_PATH)
    if not data or "aliases" not in data:
        data = build_alias_cache(use_gemini=False)
    return data.get("aliases", {}), data.get("mode", "offline-seeded")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build multilingual wind-band alias cache.")
    parser.add_argument("--use-gemini", action="store_true", help="Optionally enrich using GEMINI_API_KEY env var.")
    args = parser.parse_args()
    build_alias_cache(use_gemini=args.use_gemini)


if __name__ == "__main__":
    main()

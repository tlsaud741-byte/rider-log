#!/usr/bin/env python3
"""행정동 경계 GeoJSON → H3 해상도 11 칸 목록 CSV(h3_11,dong,gu).

사용: python3 tools/dong_cells.py <dongs.geojson> <출력.csv>
출처 표기: 통계청 SGIS 행정동 경계 가공본(admdongkor, CC BY 4.0) 등 공개 행정 경계만 사용.
"""
import csv, json, sys
import h3


def build_dong_cells(geojson_path, out_csv, res=11):
    data = json.load(open(geojson_path, encoding='utf-8'))
    rows = []
    seen = set()
    for feat in data.get('features', []):
        props = feat.get('properties') or {}
        dong = props.get('name') or props.get('dong') or ''
        gu = props.get('gu') or ''
        geom = feat.get('geometry')
        if not geom:
            continue
        cells = h3.geo_to_cells(geom, res)
        for c in sorted(cells):
            if c in seen:
                continue
            seen.add(c)
            rows.append((c, dong, gu))
    with open(out_csv, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['h3_11', 'dong', 'gu'])
        w.writerows(rows)
    return len(rows)


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    n = build_dong_cells(sys.argv[1], sys.argv[2])
    print('생성 완료: %d개 H3(해상도 11) 칸 → %s' % (n, sys.argv[2]))

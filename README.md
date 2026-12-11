# Climate Atlas · 세계 기후 지도

NASA POWER의 MERRA-2 자료로 1981년부터 2025년까지 세계의 기온, 강수량, 육지 증발량을 비교할 수 있습니다. 쾨펜–가이거 기후 유형도 함께 볼 수 있습니다.

## 실행

프로젝트 폴더에서 서버를 시작하고 브라우저에서 `http://127.0.0.1:8000`을 엽니다. 수집한 데이터가 포함되어 있어 사이트를 보는 데는 인터넷 연결이나 npm 패키지 설치가 필요하지 않습니다.

```powershell
python -m http.server 8000 --bind 127.0.0.1 --directory site
```

지구본과 평면 지도는 드래그로 돌리거나 이동할 수 있습니다. 확대·축소 버튼, 마우스 휠 또는 두 손가락으로 배율을 바꿀 수 있습니다. 지도에서 위치를 누르면 선택한 레이어의 격자값이 표시됩니다.

## GitHub Pages에 배포

1. 프로젝트 파일을 GitHub 저장소의 기본 브랜치에 올립니다. `.github/workflows/pages.yml`과 연도별 자료가 들어 있는 `site/data`를 함께 올립니다.
2. 저장소의 **Settings → Pages → Build and deployment → Source**에서 **GitHub Actions**를 선택합니다.
3. **Actions → Deploy Climate Atlas to GitHub Pages → Run workflow**를 눌러 첫 배포를 시작합니다. 이후 기본 브랜치에 푸시하면 자동으로 배포됩니다.

배포된 주소는 저장소의 **Settings → Pages**에서 확인할 수 있습니다. 일반 프로젝트 저장소의 주소는 `https://<계정>.github.io/<저장소>/` 형식입니다. 배포에는 `site` 폴더에 포함된 정적 파일과 데이터를 사용합니다. [GitHub Pages 공식 안내](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## NASA 자료 다시 수집하기

Node.js 20 이상과 인터넷 연결이 필요합니다. 연도를 생략하면 1981–2025년 자료를 생성합니다.

```powershell
npm ci
npm run collect -- 1981 2025
```

[`scripts/collect-nasa.mjs`](scripts/collect-nasa.mjs)는 NASA의 공개 Zarr 자료를 읽고 `site/data`에 연도별 파일과 연도 목록을 저장합니다. 지도 경계선 파일이 없으면 Natural Earth에서 함께 내려받습니다. 원본 격자 조각은 `.cache/power`에 재사용할 수 있도록 보관합니다.

| 레이어 | 원본 및 처리 |
| --- | --- |
| 기온 | NASA POWER 연평균 2m 기온 `T2M`을 °C로 표시 |
| 강수량 | NASA POWER 연간 누적 강수량 `PRECTOTCORR_SUM`을 mm로 표시 |
| 증발량 | NASA POWER 육지 증발량 `EVLAND`의 연평균 일일 값에 연간 일수를 곱해 mm로 표시 |
| 기후 유형 | 월별 평균 기온과 월 누적 강수량의 30년 평균으로 분류. 1981–2010년 선택 시 첫 30년인 1981–2010년 평균을 적용하고, 2011년부터는 선택 연도까지의 최근 30년 평균을 적용 |

위도 0.5° × 경도 0.625° 격자에서 위치와 가장 가까운 값을 표시합니다. 해안이나 산지에서는 개별 관측소의 값과 다를 수 있습니다. 육지 증발량과 기후 유형은 육상에 표시하며, 원본 자료에 빈 격자가 있으면 회색으로 표시합니다.

## 출처

- [NASA POWER 공개 데이터](https://registry.opendata.aws/nasa-power/) · NASA Langley Research Center, MERRA-2.
- [쾨펜–가이거 분류 기준](https://doi.org/10.1038/s41597-023-02549-6) · Beck 외, 2023.
- [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) · 해안선 및 국경선, 퍼블릭 도메인.
- [Pretendard](https://github.com/orioncactus/pretendard/tree/v1.3.9) · SIL Open Font License.

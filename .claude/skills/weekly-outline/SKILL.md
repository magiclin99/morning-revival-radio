---
name: weekly-outline
description: 每週一雲端排程無人看管執行：抓晨興聖言網頁最新一週，若還沒做過就用 /meeting-to-md 和 /outline-page 做成綱要網頁、開 PR 並自動合併上線，最後發 Slack 通知到 #claude。使用者執行 /weekly-outline，或排程 prompt 要求「做本週綱要」時使用。
---

# 每週綱要（無人看管）

這個 skill 在雲端排程裏跑，**沒有人可以回答問題**。凡是原本要問使用者的地方，照下面的「預設決定」處理，並把判斷寫進 PR 描述。驗證通過就自動合併上線，使用者事後看 PR 描述和 Slack 審；有疑點要改，再開一個修正 PR。

來源網址：`https://churchintamsui.wixsite.com/index/morning-revival`

## 步驟

### 1. 找出 cloud-food

經文資料在另一個 repo `magiclin99/cloud-food` 的 `verses/`。排程會把兩個 repo 都 clone 下來，位置不固定，先找：

```bash
find / -maxdepth 4 -type d -name verses -path '*cloud-food*' 2>/dev/null | head -1
```

找不到就 `git clone --depth 1 https://github.com/magiclin99/cloud-food /tmp/cloud-food`。

### 2. 判斷要不要做

抓網頁（照 `/meeting-to-md` 步驟 1、2），讀出：
- `<h2>` 的特會名稱與總題
- 篇題「第N週、…」

#### 2a. 查表決定特會代號和首頁鍵

用 `<h2>` 開頭的年份（「二○二六年」→ 2026）和特會名稱查下表。音檔資料夾從 2013 年起每年都是這七個，編號固定：

| `<h2>` 含有 | 音檔資料夾（首頁鍵的中段） | 特會代號（`public/outlines/` 底下的資料夾） |
|---|---|---|
| 春節 | `<年>/1-Chinese-NY` | `<年>-chinese-ny` |
| 春季國際長老及負責弟兄訓練 | `<年>/2-Spring-Elders` | `<年>-spring-itero` |
| 國殤節 | `<年>/3-Memorial-Day` | `<年>-memorial-day` |
| 夏季訓練 | `<年>/4-Summer-Training` | `<年>-summer-training` |
| 秋季國際長老及負責弟兄訓練 | `<年>/5-Fall-Elders` | `<年>-fall-itero` |
| 感恩節 | `<年>/6-Thanksgiving` | `<年>-thanksgiving` |
| 冬季訓練 | `<年>/7-Winter-Training` | `<年>-winter-training` |

首頁鍵是 `<音檔資料夾>/week<N>`，資料檔是 `public/outlines/<特會代號>/w<N>.json`，網址是 `outlines/viewer.html?w=<特會代號>/w<N>`。

- **年份照 `<h2>` 寫的**，不要用今天的日期推。冬季訓練常在年底舉行、晨興聖言跨到隔年，資料夾仍跟著特會的年份。
- 對不上表裏任何一列（名稱沒看過、同時對到兩列、看不出年份）就**不要猜**：發 Slack「⚠️ 無法判斷特會」那則訊息，結束，不開 PR。
- 查到的代號如果跟 `index.json` 現有的都不同，就是**換了新特會**。照常往下做，但 PR 描述要加一段「新特會，代號為自動判斷（請確認）」，寫出首頁鍵和特會代號。雲端沒辦法查音檔目錄，萬一資料夾名稱不同，使用者改 `index.json` 的鍵就好。

#### 2b. 判斷要不要做

| 狀況 | 處理 |
|---|---|
| 首頁鍵 `<音檔資料夾>/week<N>` 已經在 `index.json` | 已經做過。發 Slack「本週沒有新內容」，結束，不開 PR。 |
| 有一個開著的 PR，分支是 `claude/outline-<特會代號>-w<N>`，或標題含「week N outline」且是同一個特會 | 已經做過、等合併。同上，結束。 |
| 其他情況（同特會的新一週，或新特會） | 往下做。 |

同一個特會的資料檔如果已經存在，順便確認它的 `doc.theme` 就是這次網頁的總題；不是的話代表查表的結果跟舊資料衝突，發「❌ 失敗」訊息說明，不要覆蓋。

### 3. 產生 .md

照 `/meeting-to-md` 做，含逐字比對。Haiku 子代理核對可以省略，但 difflib 比對一定要做，差異只能是允許的改動。

### 4. 產生資料檔

照 `/outline-page` 步驟 1～3 做，**預設決定**：

- **跨章、整章的出處：一律做成連結卡片，不用問。** 使用者之前每次都選卡片。
- 出處判讀有疑慮（沒寫書名、「4節」接哪章、原文看起來是錯字等），照判讀規則選最合理的，**記下來寫進 PR 描述**。
- 原文錯字照抄，也寫進 PR 描述。

### 5. 接到首頁

在 `public/outlines/index.json` 加一筆，鍵和值用步驟 2a 查到的：例如感恩節特會第一週是 `"2026/6-Thanksgiving/week1": "outlines/viewer.html?w=2026-thanksgiving/w1"`。同一特會的其他週已經在表裏的話，格式要跟它們一致。

雲端不一定連得到音檔目錄的主機，**不要**為了查資料夾去下載 plist。

### 6. 驗證（不用瀏覽器）

```bash
python3 -I - public/outlines/<特會代號>/w<N>.json <<'EOF'
import sys, json
d = json.load(open(sys.argv[1], encoding='utf-8'))
doc = d['doc']
assert len(doc['outline']) in (5, 6) and len(doc['days']) == 6, (len(doc['outline']), len(doc['days']))
assert doc['week'].startswith('第'), doc['week']
assert d['verses'], 'no verses'
ids = [it['id'] for day in doc['outline'] for it in day['items']]
assert not any('~' in i for i in ids), '綱要編號重複，.md 的層級可能有錯'
print('ok', doc['week'], len(ids), 'items', len(d['verses']), 'verses')
EOF
python3 -c "import json; json.load(open('public/outlines/index.json'))"
```

綱要有時把兩天合併（「週一、週二」），所以 `outline` 是 5 或 6 組；`days` 一定是 6 天。

build.py 的輸出（綱要條數、天數、卡片清單）要記下來放進 PR。

### 7. 開 PR 並合併

- 分支：`claude/outline-<代號>-w<N>`
- 只 commit `public/outlines/` 底下的檔案。
- 標題：`Add week N outline page for <特會簡稱>`
- 描述：
  - 新增的資料檔路徑、網址與篇題
  - build 統計、連結卡片清單
  - 新特會的話：「新特會，代號為自動判斷（請確認）」一段（見步驟 2a）
  - 「請確認」：所有出處判讀疑點、原文錯字
  - 結尾只放 `🤖 Generated with [Claude Code](https://claude.com/claude-code)`，**不要附 session 連結**。
- 開好 PR 後**自動合併**（使用者 2026-12 決定改成自動上線）：

  ```bash
  # 剛開的 PR mergeable 可能還是 null，等幾秒再查
  for i in 1 2 3 4 5; do
    m=$(gh api repos/magiclin99/morning-revival-radio/pulls/<PR號碼> --jq .mergeable)
    [ "$m" != "null" ] && break; sleep 5
  done
  gh api -X PUT repos/magiclin99/morning-revival-radio/pulls/<PR號碼>/merge -f merge_method=merge
  ```

  - 用 `merge_method=merge`，跟以前手動合併的 merge commit 一致。
  - 回應要有 `"merged": true`。合併會自動觸發部署（`daily-update.yml` 的 push 觸發），幾分鐘後上線。
  - 合併後把本機的 main 也拉到最新，再刪掉遠端分支：`gh api -X DELETE repos/magiclin99/morning-revival-radio/git/refs/heads/<分支>`。
- **不能合併的情況**（PR 留著不合，Slack 用「⚠️ 已開 PR、未合併」那則）：
  - 步驟 3 的 difflib 比對或步驟 6 的驗證沒過。
  - `mergeable` 是 `false`（有衝突），或合併 API 回錯誤。
  - PR 改到了 `public/outlines/` 以外的檔案。
- 新特會（代號為自動判斷）和出處判讀疑點**照樣合併**，在 Slack 寫清楚讓使用者事後確認。

### 8. 發 Slack

Slack bot token 由雲端環境的 network secret 在請求離開機器時自動加上，**不要自己帶 Authorization 標頭，也不要找 token**。

```bash
python3 -I - <<'EOF' > /tmp/slack.json
import json
text = """<訊息內容>"""
print(json.dumps({"channel": "#claude", "text": text}, ensure_ascii=False))
EOF
curl -s -X POST https://slack.com/api/chat.postMessage \
  -H 'Content-type: application/json; charset=utf-8' --data @/tmp/slack.json
```

回應要有 `"ok":true`。失敗（例如 `not_authed`、403 `host_not_allowed`）就把錯誤寫在 session 最後的總結，不要重試其他方式。

訊息內容：

- 做完並合併：`📖 第N週綱要已上線：<篇題>` ＋ PR 連結 ＋「請確認」的疑點（沒有就寫「無」）
- 開了 PR 但沒合併：`⚠️ 第N週綱要已開 PR、未合併：<原因一句話>` ＋ PR 連結
- 沒有新內容：`本週晨興聖言還沒更新（網頁仍是第N週），這次沒有產出。`
- 換了新特會而且做完：同「做完並合併」，另外加一行 `🆕 新特會：<特會名稱>『<總題>』，代號 <特會代號>、首頁鍵 <首頁鍵>（自動判斷，請確認）`
- 無法判斷特會：`⚠️ 網頁上的特會對不上對照表：<h2 全文>，第N週，需要手動設定特會代號與音檔資料夾。`
- 出錯：`❌ 第N週綱要失敗：<原因一句話>`

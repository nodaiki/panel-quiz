# Panel Quiz 25

React + TypeScript + Vite と FastAPI で作る、25枚パネルクイズ + 早押しのWebアプリです。

## 構成

```text
panel-quiz/
  backend/
    main.py
    requirements.txt
  frontend/
    src/
    package.json
  render.yaml
```

## ローカル起動

### backend

PowerShell で以下を実行します。

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
fastapi dev main.py
```

API は `http://localhost:8000`、WebSocket は `ws://localhost:8000/ws` で起動します。

### frontend

別の PowerShell で以下を実行します。

```powershell
cd frontend
npm install
npm run dev
```

通常は `http://localhost:5173` を開きます。

## 画面

- `/` : トップ画面
- `/host` : ホスト画面
- `/user` : ユーザ画面

## デプロイ方針

このアプリは WebSocket を使うため、frontend と backend を分けてデプロイします。

- frontend: 静的サイト
- backend: WebSocket対応の常駐Webサービス

Renderを使う場合は、このリポジトリ直下の `render.yaml` をBlueprintとして使えます。

## Renderでのデプロイ手順

1. このプロジェクトをGitHubリポジトリにpushします。
2. RenderでGitHubリポジトリを接続します。
3. `render.yaml` を使ってBlueprint deployします。
4. 先にbackendのURLを確認します。
5. frontendの環境変数 `VITE_WS_URL` にbackendのWebSocket URLを設定します。
6. backendの環境変数 `FRONTEND_ORIGINS` にfrontendのURLを設定します。
7. frontendとbackendを再デプロイします。

## Render環境変数

### backend

```text
FRONTEND_ORIGINS=https://あなたの-frontend-url.onrender.com
```

複数URLを許可する場合はカンマ区切りです。

```text
FRONTEND_ORIGINS=https://example.com,https://www.example.com
```

### frontend

```text
VITE_WS_URL=wss://あなたの-backend-url.onrender.com/ws
```

ローカルでは未設定でも `ws://localhost:8000/ws` に接続します。

## Renderを手動設定する場合

### backend Web Service

```text
Root Directory: backend
Build Command: pip install -r requirements.txt
Start Command: uvicorn main:app --host 0.0.0.0 --port $PORT
```

### frontend Static Site

```text
Root Directory: frontend
Build Command: npm install && npm run build
Publish Directory: dist
```

SPAルーティング用に、すべてのパスを `/index.html` にrewriteします。

## MVPでできること

- ユーザがニックネームとグループ名で参加
- 複数ユーザの早押し順をリアルタイム同期
- ホストによる早押しリセット
- 5x5、25枚のパネル表示
- 正解者の所属グループにパネル獲得権を渡す
- ホストがグループ単位でパネル所有者を設定
- グループ別の獲得パネル枚数を得点として表示
- アタックチャンスON時に獲得済みパネルの奪取
- 正解、不正解結果の通知
- 不正解者または指定ユーザの1問休み
- 次の問題で早押し順と1問休みを解除
- ホスト画面に簡易パスワード

## 注意

現在の状態管理はサーバーのメモリ上です。backendが再起動すると、参加者、早押し順、パネル状態はリセットされます。本番運用で状態を残したい場合は、次の段階でDBやRedisを追加してください。

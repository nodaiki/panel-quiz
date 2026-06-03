import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";

type QuizUser = {
  id: string;
  nickname: string;
  group: string;
};

type QuizResult = {
  type: "correct" | "incorrect" | null;
  nickname: string | null;
  group: string | null;
  message: string | null;
};

type QuizState = {
  type: "state";
  users: QuizUser[];
  groups: string[];
  scores: Record<string, number>;
  buzzOrder: string[];
  restUsers: string[];
  panels: (string | null)[];
  attackChance: boolean;
  lastResult: QuizResult;
};

type ServerMessage =
  | QuizState
  | { type: "buzz_order"; order: string[] }
  | {
      type: "result";
      resultType: QuizResult["type"];
      nickname: string | null;
      group: string | null;
      message: string | null;
    }
  | { type: "error"; message: string };

type ClientEvent =
  | { type: "join"; nickname: string; group: string }
  | { type: "buzz"; nickname: string }
  | { type: "reset_buzz" }
  | { type: "correct"; nickname?: string }
  | { type: "incorrect"; nickname?: string }
  | { type: "next_question" }
  | { type: "set_panel_owner"; panelIndex: number; owner: string | null }
  | { type: "toggle_attack_chance"; enabled: boolean }
  | { type: "set_rest_user"; nickname: string; resting: boolean };

const emptyState: QuizState = {
  type: "state",
  users: [],
  groups: [],
  scores: {},
  buzzOrder: [],
  restUsers: [],
  panels: Array.from({ length: 25 }, () => null),
  attackChance: false,
  lastResult: { type: null, nickname: null, group: null, message: null },
};

const groupColors = [
  "#d93b3b",
  "#2367d1",
  "#158f59",
  "#d79b12",
  "#7c3aed",
  "#c026d3",
  "#0f8a9d",
  "#ef6c00",
];

const websocketUrl = import.meta.env.VITE_WS_URL ?? "ws://localhost:8000/ws";

function useQuizSocket() {
  const [state, setState] = useState<QuizState>(emptyState);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(websocketUrl);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onerror = () => setError("WebSocketに接続できません。backend が起動しているか確認してください。");
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerMessage;
      if (message.type === "state") {
        setState(message);
        setError("");
      }
      if (message.type === "buzz_order") {
        setState((current) => ({ ...current, buzzOrder: message.order }));
      }
      if (message.type === "result") {
        setState((current) => ({
          ...current,
          lastResult: {
            type: message.resultType,
            nickname: message.nickname,
            group: message.group,
            message: message.message,
          },
        }));
      }
      if (message.type === "error") {
        setError(message.message);
      }
    };

    return () => ws.close();
  }, []);

  const send = (event: ClientEvent) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(event));
    } else {
      setError("サーバーに未接続です。");
    }
  };

  return { state, connected, error, send };
}

function colorForGroup(group: string | null, groups: string[]) {
  if (!group) return "#f6f4ef";
  const index = Math.max(groups.indexOf(group), 0);
  return groupColors[index % groupColors.length];
}

function userByNickname(users: QuizUser[], nickname: string) {
  return users.find((user) => user.nickname === nickname);
}

function StatusBar({ connected, error }: { connected: boolean; error: string }) {
  return (
    <div className="status-row">
      <span className={connected ? "status-dot online" : "status-dot"} />
      <span>{connected ? "接続中" : "未接続"}</span>
      {error && <strong className="error-text">{error}</strong>}
    </div>
  );
}

function Home() {
  return (
    <main className="home">
      <section className="home-hero">
        <p className="eyebrow">Local MVP</p>
        <h1>Panel Quiz 25</h1>
        <p>25枚パネルと早押しを同時に管理できる、ローカル用クイズ進行ツールです。</p>
        <div className="home-actions">
          <Link className="primary-link" to="/host">
            ホスト画面
          </Link>
          <Link className="secondary-link" to="/user">
            ユーザ画面
          </Link>
        </div>
      </section>
    </main>
  );
}

const HOST_PASSWORD = "09170121";

function HostPage() {
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [unlocked, setUnlocked] = useState(sessionStorage.getItem("hostUnlocked") === "true");

  const unlockHost = (event: FormEvent) => {
    event.preventDefault();
    if (password === HOST_PASSWORD) {
      sessionStorage.setItem("hostUnlocked", "true");
      setUnlocked(true);
      setPasswordError("");
      return;
    }
    setPasswordError("パスワードが違います。");
  };

  if (unlocked) {
    return <HostDashboard />;
  }

  return (
    <main className="join-screen">
      <form className="join-card" onSubmit={unlockHost}>
        <p className="eyebrow">Host</p>
        <h1>Panel Quiz 25</h1>
        <label>
          ホストパスワード
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="パスワード"
            type="password"
          />
        </label>
        {passwordError && <p className="error-text">{passwordError}</p>}
        <button className="primary-button" type="submit">
          入室する
        </button>
        <Link to="/">トップへ</Link>
      </form>
    </main>
  );
}

function HostDashboard() {
  const { state, connected, error, send } = useQuizSocket();
  const [selectedOwner, setSelectedOwner] = useState("");
  const [manualOwner, setManualOwner] = useState("");
  const [restName, setRestName] = useState("");

  const ownerChoices = useMemo(() => state.groups, [state.groups]);
  const targetNickname = state.buzzOrder[0] ?? "";
  const targetUser = userByNickname(state.users, targetNickname);
  const targetGroup =
    state.lastResult.type === "correct" && state.lastResult.group
      ? state.lastResult.group
      : targetUser?.group ?? "";
  const activeOwner = selectedOwner === "__clear" ? "" : manualOwner.trim() || selectedOwner || targetGroup;

  const setPanelOwner = (panelIndex: number) => {
    send({
      type: "set_panel_owner",
      panelIndex,
      owner: activeOwner || null,
    });
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Host</p>
          <h1>Panel Quiz 25</h1>
        </div>
        <Link to="/">トップへ</Link>
      </header>

      <StatusBar connected={connected} error={error} />

      <section className="host-layout">
        <div className="board-panel">
          <div className="panel-toolbar">
            <label>
              パネル獲得グループ
              <select value={selectedOwner} onChange={(event) => setSelectedOwner(event.target.value)}>
                <option value="">正解/早押し1位のグループ</option>
                <option value="__clear">未獲得に戻す</option>
                {ownerChoices.map((group) => (
                  <option value={group} key={group}>
                    {group}
                  </option>
                ))}
              </select>
            </label>
            <label>
              グループ手入力
              <input
                value={manualOwner}
                onChange={(event) => setManualOwner(event.target.value)}
                placeholder="グループ名"
              />
            </label>
          </div>

          <div className="quiz-board">
            {state.panels.map((owner, index) => (
              <button
                className="quiz-tile"
                key={index}
                onClick={() => setPanelOwner(index)}
                style={{ backgroundColor: colorForGroup(owner, state.groups) }}
                title={owner ? `${owner} のパネル` : "未獲得"}
              >
                <span>{index + 1}</span>
                <strong>{owner ?? "OPEN"}</strong>
              </button>
            ))}
          </div>
        </div>

        <aside className="control-panel">
          <section>
            <div className="section-title">
              <h2>早押し順</h2>
              <button onClick={() => send({ type: "reset_buzz" })}>早押しリセット</button>
            </div>
            <p className="current-target">
              判定対象: {targetNickname ? `${targetNickname} / ${targetUser?.group ?? "グループ未設定"}` : "なし"}
            </p>
            <ol className="buzz-list">
              {state.buzzOrder.length === 0 && <li className="muted">まだ押されていません</li>}
              {state.buzzOrder.map((name, index) => {
                const user = userByNickname(state.users, name);
                return (
                  <li key={name}>
                    <span>{index + 1}</span>
                    <div>
                      <strong>{name}</strong>
                      <small>{user?.group ?? "グループ未設定"}</small>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          <section>
            <h2>グループ得点</h2>
            <div className="score-list">
              {state.groups.length === 0 && <span className="muted">なし</span>}
              {state.groups.map((group) => (
                <div className="score-row" key={group}>
                  <span className="color-swatch" style={{ backgroundColor: colorForGroup(group, state.groups) }} />
                  <strong>{group}</strong>
                  <b>{state.scores[group] ?? 0} 枚</b>
                </div>
              ))}
            </div>
          </section>

          <section className="button-grid">
            <button className="correct" onClick={() => send({ type: "correct", nickname: targetNickname })}>
              正解
            </button>
            <button className="incorrect" onClick={() => send({ type: "incorrect", nickname: targetNickname })}>
              不正解
            </button>
            <button onClick={() => send({ type: "next_question" })}>次の問題</button>
            <button
              className={state.attackChance ? "attack active" : "attack"}
              onClick={() => send({ type: "toggle_attack_chance", enabled: !state.attackChance })}
            >
              アタックチャンス {state.attackChance ? "ON" : "OFF"}
            </button>
          </section>

          <section>
            <h2>1問休み</h2>
            <div className="inline-form">
              <input
                value={restName}
                onChange={(event) => setRestName(event.target.value)}
                placeholder="ニックネーム"
              />
              <button onClick={() => send({ type: "set_rest_user", nickname: restName, resting: true })}>
                休みにする
              </button>
              <button onClick={() => send({ type: "set_rest_user", nickname: restName, resting: false })}>
                解除
              </button>
            </div>
            <div className="chips">
              {state.restUsers.length === 0 && <span className="muted">なし</span>}
              {state.restUsers.map((name) => (
                <span className="chip" key={name}>
                  {name}
                </span>
              ))}
            </div>
          </section>

          <section>
            <h2>参加中ユーザ</h2>
            <div className="player-list">
              {state.users.map((user) => (
                <span
                  className="player-pill"
                  key={user.id}
                  style={{ borderColor: colorForGroup(user.group, state.groups) }}
                >
                  {user.nickname}
                  <small>{user.group}</small>
                </span>
              ))}
            </div>
          </section>

          {state.lastResult.message && <p className={`result ${state.lastResult.type}`}>{state.lastResult.message}</p>}
        </aside>
      </section>
    </main>
  );
}

function UserPage() {
  const { state, connected, error, send } = useQuizSocket();
  const [nickname, setNickname] = useState(localStorage.getItem("panelQuizNickname") ?? "");
  const [group, setGroup] = useState(localStorage.getItem("panelQuizGroup") ?? "");
  const [joined, setJoined] = useState(false);

  const resting = joined && state.restUsers.includes(nickname);
  const buzzIndex = state.buzzOrder.indexOf(nickname);
  const alreadyBuzzed = buzzIndex >= 0;

  const join = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = nickname.trim();
    const trimmedGroup = group.trim() || "未所属";
    if (!trimmedName) return;
    setNickname(trimmedName);
    setGroup(trimmedGroup);
    localStorage.setItem("panelQuizNickname", trimmedName);
    localStorage.setItem("panelQuizGroup", trimmedGroup);
    setJoined(true);
    send({ type: "join", nickname: trimmedName, group: trimmedGroup });
  };

  const buzz = () => {
    send({ type: "buzz", nickname });
  };

  if (!joined) {
    return (
      <main className="join-screen">
        <form className="join-card" onSubmit={join}>
          <p className="eyebrow">User</p>
          <h1>Panel Quiz 25</h1>
          <StatusBar connected={connected} error={error} />
          <label>
            ニックネーム
            <input value={nickname} onChange={(event) => setNickname(event.target.value)} placeholder="例: 山田" />
          </label>
          <label>
            グループ
            <input value={group} onChange={(event) => setGroup(event.target.value)} placeholder="例: 赤チーム" />
          </label>
          <button className="primary-button" type="submit">
            参加する
          </button>
          <Link to="/">トップへ</Link>
        </form>
      </main>
    );
  }

  return (
    <main className="user-screen">
      <header className="topbar compact">
        <div>
          <p className="eyebrow">Player</p>
          <h1>{nickname}</h1>
          <p className="group-label">{group}</p>
        </div>
        <Link to="/">トップへ</Link>
      </header>

      <StatusBar connected={connected} error={error} />

      <button className="buzz-button" onClick={buzz} disabled={resting || alreadyBuzzed}>
        {resting ? "1問休み" : alreadyBuzzed ? `${buzzIndex + 1}番` : "PUSH"}
      </button>

      <section className="user-status">
        <p>{alreadyBuzzed ? `早押し ${buzzIndex + 1}番です。` : "まだ早押しできます。"}</p>
        {resting && <p className="error-text">現在1問休み中です。次の問題で解除されます。</p>}
        {state.attackChance && <p className="attack-note">アタックチャンス中</p>}
        {state.lastResult.message && <p className={`result ${state.lastResult.type}`}>{state.lastResult.message}</p>}
      </section>

      <ol className="buzz-list user">
        {state.buzzOrder.map((name, index) => {
          const user = userByNickname(state.users, name);
          return (
            <li className={name === nickname ? "mine" : ""} key={name}>
              <span>{index + 1}</span>
              <div>
                <strong>{name}</strong>
                <small>{user?.group ?? "グループ未設定"}</small>
              </div>
            </li>
          );
        })}
      </ol>
    </main>
  );
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/host" element={<HostPage />} />
        <Route path="/user" element={<UserPage />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;

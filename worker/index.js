// Orignal Rush : serveur des parties en ligne (2 a 8 joueurs).
// Le site (fichiers statiques) est servi par "assets"; ce Worker ne recoit que /ws et /api/*.
//   /ws?room=1234&role=host&n=5   -> l'hote ouvre une salle pour 5 joueurs au total
//   /ws?room=1234&role=join       -> un ami rejoint la salle (prend la prochaine place humaine libre)
// Une salle = un Durable Object. Siege 0 = l'hote (joue toujours). Sieges 1..n-1 = humains (remplis par
// les invites, dans l'ordre ou l'hote les a places via "start") ou robots (simules par l'hote, siege -1
// dans "sm"). Contrairement a Chess Rush, Orignal Rush n'a aucune information cachee (plateau, mises et
// animaux sont tous publics), donc il n'y a qu'un seul type d'action ("act") et chaque action fait
// toujours passer le tour (pas d'equivalent du "fog" libre de Chess Rush). Comme pour les autres jeux
// Xalibur en ligne : pas de classement ni de comptes, on joue entre amis, le serveur ne filtre que l'ordre
// des tours et relaie tout le reste tel quel.

const enc = new TextEncoder();
const dec = new TextDecoder();
const txt = (m) => (typeof m === "string" ? m : dec.decode(m));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      const room = (url.searchParams.get("room") || "").replace(/[^0-9]/g, "");
      if (room.length !== 4) return new Response("code de salle invalide", { status: 400 });
      if (req.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu", { status: 426 });
      const stub = env.SALLES.get(env.SALLES.idFromName(room));
      return stub.fetch(req);
    }
    if (url.pathname === "/api/statut") return Response.json({ ok: true, jeu: "orignal-rush" }, { headers: { "Access-Control-Allow-Origin": "*" } });
    return env.ASSETS.fetch(req);
  },
};

export class Salle {
  constructor(state, env) {
    this.state = state;
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  sockets(tag) {
    return this.state.getWebSockets(tag).filter((w) => w.readyState === 1 || w.readyState === undefined);   // 1 = OPEN
  }

  send(ws, obj) {
    try { ws.send(enc.encode(typeof obj === "string" ? obj : JSON.stringify(obj))); } catch (e) {}
  }

  // tous les autres sockets de la salle (hote et invites)
  others(ws) {
    return [...this.sockets("host"), ...this.sockets("guest")].filter((w) => w !== ws);
  }

  refuse(server, client, msg, code) {
    this.state.acceptWebSocket(server, ["refus"]);
    this.send(server, { t: "err", m: msg });
    try { server.close(code, msg); } catch (e) {}
    return new Response(null, { status: 101, webSocket: client });
  }

  async fetch(req) {
    const url = new URL(req.url);
    const r = url.searchParams.get("role");
    const role = r === "host" ? "host" : (r === "rejoin" ? "rejoin" : "join");
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    if (role === "rejoin") {
      // un joueur dont la connexion est tombee revient a sa place : on lui renvoie les actions manquees
      const slot = Math.min(7, Math.max(0, parseInt(url.searchParams.get("slot")) || 0)), tag = slot === 0 ? "host" : "guest";
      const st2 = await this.state.storage.get("start");
      if (!st2) return this.refuse(server, client, "introuvable", 4002);
      if (this.sockets(tag).some((w) => (w.deserializeAttachment() || {}).slot === slot)) return this.refuse(server, client, "pris", 4001);
      const log = (await this.state.storage.get("log")) || [];
      const k = Math.max(0, parseInt(url.searchParams.get("k")) || 0);
      this.state.acceptWebSocket(server, [tag]);
      server.serializeAttachment({ role: tag, slot });
      this.send(server, { t: "ok", slot, sync: log.slice(k), total: log.length });
      for (const o of this.others(server)) this.send(o, { t: "back", slot });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (role === "host") {
      if (this.sockets("host").length > 0) return this.refuse(server, client, "pris", 4001);   // code deja pris : le jeu en tire un autre
      const n = Math.min(8, Math.max(2, parseInt(url.searchParams.get("n")) || 2));
      await this.state.storage.delete("ts"); await this.state.storage.delete("start"); await this.state.storage.delete("log");
      await this.state.storage.put("n", n);
      this.state.acceptWebSocket(server, ["host"]);
      server.serializeAttachment({ role: "host", slot: 0 });
      this.send(server, { t: "ok", slot: 0 });
      return new Response(null, { status: 101, webSocket: client });
    }

    const host = this.sockets("host")[0];
    if (!host) return this.refuse(server, client, "introuvable", 4002);
    const n = (await this.state.storage.get("n")) || 2;
    const used = this.sockets("guest").map((w) => (w.deserializeAttachment() || {}).slot);
    let slot = 0;
    for (let k = 1; k < n; k++) if (!used.includes(k)) { slot = k; break; }
    if (slot === 0 || (await this.state.storage.get("start"))) return this.refuse(server, client, "pleine", 4002);
    this.state.acceptWebSocket(server, ["guest"]);
    server.serializeAttachment({ role: "guest", slot });
    this.send(server, { t: "ok", slot });
    this.send(host, { t: "hello", slot });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, msg) {
    const a = ws.deserializeAttachment() || {};
    const str = txt(msg);
    if (str === "ping") return;
    let m;
    try { m = JSON.parse(str); } catch (e) { return; }
    if (!m || typeof m.t !== "string") return;
    const slot = a.slot, st = this.state.storage;
    let out = str;

    if (m.t === "start" && a.role === "host") {
      // l'hote lance la partie : m.sm[siege] = numero de place (0 = hote), ou -1 = robot joue par l'hote
      if (!Array.isArray(m.sm)) return;
      await st.put("sm", m.sm); await st.put("ts", 0); await st.put("start", m); await st.put("log", []);
    } else if (m.t === "act") {
      const sm = await st.get("sm");
      if (!sm) return;   // partie pas encore lancee
      const ts = (await st.get("ts")) || 0, owner = sm[ts];
      if (!(owner === slot || (owner === -1 && a.role === "host"))) { this.send(ws, { t: "err", m: "hors-tour" }); return; }
      await st.put("ts", (ts + 1) % sm.length);
      const log = (await st.get("log")) || [];
      log.push(m); await st.put("log", log);   // pour la reconnexion
    } else if (m.t === "leave") {
      // depart voulu (menu, abandon) : les autres joueurs n'attendent pas
      ws.serializeAttachment({ ...a, left: true });
      for (const o of this.others(ws)) this.send(o, { t: "bye", slot: a.slot });
      return;
    } else if (m.t !== "chat") {
      return;   // message inconnu : ignore
    }
    for (const o of this.others(ws)) this.send(o, out);
  }

  async webSocketClose(ws) { await this.left(ws); }
  async webSocketError(ws) { await this.left(ws); }

  // connexion tombee : pendant une partie, les autres joueurs attendent le retour (message "away") ; sinon
  // (salle d'attente avant le debut) on previent que la place s'est liberee
  async left(ws) {
    const a = ws.deserializeAttachment() || {};
    const started = await this.state.storage.get("start");
    if (!a.left) {
      if (started) { for (const o of this.others(ws)) this.send(o, { t: "away", slot: a.slot }); }
      else if (a.role === "host") for (const g of this.sockets("guest")) { this.send(g, { t: "bye", slot: a.slot }); try { g.close(4003, "hote parti"); } catch (e) {} }
      else for (const h of this.sockets("host")) this.send(h, { t: "bye", slot: a.slot });
    }
    try { ws.close(1000, "fin"); } catch (e) {}
  }
}

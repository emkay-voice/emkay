// Emkay – Music Assistant through Home Assistant (#179).
//
// ovos-media-provider-ha-music only sends bus messages; this answers them
// with Home Assistant's own Music Assistant actions, on the connection Emkay
// already has (ha-device.js). Music Assistant itself can't be reached from
// the page: it is usually http:// on the local network (mixed content) and
// sends no CORS headers. The same messages as ovos-phal-plugin-ha-link's
// music.py, which answers them on a device or in Emkay Home:
//
//   ovos.ha.music.players {}            -> {available, error, players, areas, here}
//   ovos.ha.music.search  {query, media_types, limit, library_only} -> {results}
//   ovos.ha.music.play    {entity_id, uri, media_type, enqueue, radio_mode} -> {ok}
//   ovos.ha.music.control {entity_id, action, volume} -> {ok}
//   ovos.ha.music.state   {entity_id}   -> {state, title, artist, ...}
//
// Only music: they reach Music Assistant's speakers and nothing else in HA.

export const MUSIC_PREFIX = "ovos.ha.music.";
const REGISTRY_MS = 60_000;
const PLATFORM = "music_assistant";
const ACTIONS = { pause: "media_pause", resume: "media_play", stop: "media_stop",
                  next: "media_next_track", previous: "media_previous_track" };
const MEDIA_TYPES = new Set(["artist", "album", "track", "playlist", "radio", "podcast", "audiobook"]);
const ENQUEUE = new Set(["play", "replace", "next", "replace_next", "add"]);

class MusicError extends Error {}

/** @param {(msg: object) => Promise<any>} call - one command on HA's WebSocket */
export function createHaMusic(call) {
  let registry = null, registryAt = 0;

  async function registries() {
    if (registry && Date.now() - registryAt < REGISTRY_MS) return registry;
    const [entities, devices, areas] = await Promise.all([
      call({ type: "config/entity_registry/list" }),
      call({ type: "config/device_registry/list" }),
      call({ type: "config/area_registry/list" }),
    ]);
    registry = { entities: entities || [], devices: devices || [], areas: areas || [] };
    registryAt = Date.now();
    return registry;
  }

  const speakers = async () => (await registries()).entities.filter((e) =>
    e.platform === PLATFORM && String(e.entity_id || "").startsWith("media_player.")
    && !e.disabled_by && !e.hidden_by);

  async function players(hereDevice) {
    const reg = await registries();
    const deviceArea = new Map(reg.devices.map((d) => [d.id, d.area_id]));
    const areas = reg.areas.map((a) => ({ area_id: a.area_id, name: a.name || "",
                                          aliases: [...(a.aliases || [])].sort() }));
    const areaName = new Map(areas.map((a) => [a.area_id, a.name]));
    const mine = await speakers();
    let states = new Map();
    if (mine.length) {
      const wanted = new Set(mine.map((e) => e.entity_id));
      states = new Map((await call({ type: "get_states" }) || [])
        .filter((s) => wanted.has(s.entity_id)).map((s) => [s.entity_id, s]));
    }
    const list = mine.map((e) => {
      const state = states.get(e.entity_id) || {};
      const areaId = e.area_id || deviceArea.get(e.device_id) || null;
      return { entity_id: e.entity_id,
               name: e.name || state.attributes?.friendly_name || e.original_name || e.entity_id,
               area_id: areaId, area: areaName.get(areaId) || "",
               state: state.state || "unavailable", config_entry_id: e.config_entry_id };
    });
    list.sort((a, b) => (a.area || "￿").localeCompare(b.area || "￿") || a.name.localeCompare(b.name));
    return { available: list.length > 0, error: list.length ? null : "no_music_assistant",
             players: list, areas, here: hereDevice ? deviceArea.get(hereDevice) ?? null : null };
  }

  async function entry() {
    const e = (await speakers()).find((s) => s.config_entry_id);
    if (!e) throw new MusicError("no_music_assistant");
    return e.config_entry_id;
  }
  async function player(entityId) {
    if (typeof entityId !== "string" || !entityId.startsWith("media_player.")) throw new MusicError("no_speaker");
    if (!(await speakers()).some((e) => e.entity_id === entityId)) throw new MusicError("not_music_assistant");
    return entityId;
  }
  async function service(domain, name, data, target, response = false) {
    const msg = { type: "call_service", domain, service: name, service_data: data };
    if (target) msg.target = target;
    if (response) msg.return_response = true;
    const r = await call(msg);
    return response ? r?.response : r;
  }

  const handlers = {
    players: (d, here) => players(here),
    async search(d) {
      const query = String(d.query || "").trim();
      if (!query) throw new MusicError("no_query");
      const data = { config_entry_id: d.config_entry_id || await entry(), name: query.slice(0, 200),
                     limit: Math.max(1, Math.min(Number(d.limit) || 5, 25)),
                     library_only: !!d.library_only };
      const types = (d.media_types || []).filter((t) => MEDIA_TYPES.has(t));
      if (types.length) data.media_type = types;
      return { results: (await service("music_assistant", "search", data, null, true)) || {} };
    },
    async play(d) {
      const entity_id = await player(d.entity_id);
      if (!d.uri) throw new MusicError("no_uri");
      const data = { media_id: String(d.uri) };
      if (MEDIA_TYPES.has(d.media_type)) data.media_type = d.media_type;
      if (ENQUEUE.has(d.enqueue)) data.enqueue = d.enqueue;
      if (d.radio_mode != null) data.radio_mode = !!d.radio_mode;
      await service("music_assistant", "play_media", data, { entity_id });
      return { ok: true };
    },
    async control(d) {
      const entity_id = await player(d.entity_id);
      if (d.action === "volume") {
        await service("media_player", "volume_set",
                      { volume_level: Math.max(0, Math.min(Number(d.volume) || 0, 1)) }, { entity_id });
      } else if (ACTIONS[d.action]) {
        await service("media_player", ACTIONS[d.action], {}, { entity_id });
      } else throw new MusicError("no_action");
      return { ok: true };
    },
    async state(d) {
      const entity_id = await player(d.entity_id);
      const s = (await call({ type: "get_states" }) || []).find((x) => x.entity_id === entity_id);
      if (!s) throw new MusicError("no_speaker");
      const a = s.attributes || {};
      return { state: s.state, title: a.media_title || "", artist: a.media_artist || "",
               album: a.media_album_name || "", image: a.entity_picture || "",
               position: a.media_position ?? null, duration: a.media_duration ?? null,
               volume: a.volume_level ?? null };
    },
  };

  return {
    /** The answer to ovos.ha.music.<kind>; never throws. */
    async answer(kind, data = {}, hereDevice = null) {
      const h = handlers[kind];
      if (!h) return { error: "unknown" };
      try { return await h(data || {}, hereDevice); }
      catch (e) { return { error: e instanceof MusicError ? e.message : `home_assistant: ${e.message || e}` }; }
    },
    forget() { registry = null; },
  };
}

/** What a request gets while Emkay isn't connected to HA. */
export const notConnected = (kind) => (kind === "players"
  ? { available: false, error: "no_home_assistant", players: [], areas: [], here: null }
  : { error: "no_home_assistant" });


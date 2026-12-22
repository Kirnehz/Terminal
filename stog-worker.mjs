const headers = {
  "Access-Control-Allow-Origin": "https://kirnehz.github.io",
  "Cache-Control": "no-store"
};

const json = (body, status = 200) => Response.json(body, { status, headers });

function stationName(name) {
  return name.trim().replace(/\s+st\.?$/i, "").toLocaleLowerCase("da-DK");
}

async function requestBoard(path, params, key) {
  const url = new URL(path, "https://www.rejseplanen.dk/api/");
  url.search = new URLSearchParams({ ...params, format: "json", accessId: key });
  const reply = await fetch(url, { signal: AbortSignal.timeout(6000), redirect: "error" });
  if (!reply.ok) throw new Error("Rejseplanen svarer ikke");
  const data = await reply.json();
  if (data.errorCode) throw new Error("Rejseplanen afviste forespørgslen");
  return data;
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET") return json({ error: "Metoden understøttes ikke." }, 405);
    const name = new URL(request.url).searchParams.get("station")?.trim();
    if (!name || name.length > 80) return json({ error: "Angiv et stationsnavn." }, 400);
    if (!env.REJSEPLANEN_ACCESS_ID) return json({ error: "Liveadgang til Rejseplanen afventer opsætning." }, 503);

    try {
      const locations = await requestBoard("location.name", { input: name, type: "S" }, env.REJSEPLANEN_ACCESS_ID);
      const station = locations.stopLocationOrCoordLocation
        ?.map(item => item.StopLocation)
        .find(stop => stop?.extId && stationName(stop.name) === stationName(name));
      if (!station) return json({ error: "Stationen blev ikke fundet." }, 404);

      const board = await requestBoard("departureBoard", { id: station.extId, duration: "60" }, env.REJSEPLANEN_ACCESS_ID);
      const departures = (board.Departure ?? [])
        .flatMap(departure => {
          const product = (departure.Product ?? []).find(item =>
            [item.catCode, item.catOutS, item.catOutL].some(value => /^(s|s-tog)$/i.test(value))
          );
          if (!product) return [];
          return [{
            line: product.line || departure.name,
            direction: departure.direction,
            time: departure.time?.slice(0, 5),
            expected: departure.rtTime?.slice(0, 5),
            cancelled: departure.cancelled === true || departure.cancelled === "true"
          }];
        })
        .slice(0, 6);
      return json({ station: station.name, departures });
    } catch {
      return json({ error: "Kunne ikke hente afgange fra Rejseplanen." }, 502);
    }
  }
};

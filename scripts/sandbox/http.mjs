import { Conflict } from "./onboarding.mjs";
import { AccessError } from "../../src/db/merchant-session.ts";
export async function serveShop(
  shop,
  host,
  req,
  res,
  auth,
  origin = "http://" + host,
  base = "/api/sandbox",
) {
  const secure = origin.startsWith("https://");
  if (secure && !auth) return res.writeHead(503).end();
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const pathname = req.url.split("?")[0];
  if (pathname !== base && !pathname.startsWith(base + "/"))
    return res.writeHead(404).end();
  const path = pathname.slice(base.length);
  const token =
    /(?:^|; *)zyra-shop=([a-f0-9]{64})(?:;|$)/.exec(
      req.headers.cookie || "",
    )?.[1] || "";
  const cookie = (value) =>
    res.appendHeader(
      "Set-Cookie",
      "zyra-shop=" +
        value +
        (secure ? "; Secure" : "") +
        "; HttpOnly; SameSite=Strict; Path=" +
        base +
        "; Max-Age=" +
        (value ? 3600 : 0),
    );
  if (
    req.headers.host !== host ||
    (req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin")
  )
    return res.writeHead(403).end();
  try {
    const user =
      auth && path === "" ? await auth.authorize(req, token) : undefined;
    if (req.method === "GET" && path === "")
      return res.end(JSON.stringify(await shop.snapshot(token)));
    if (
      req.method !== "POST" ||
      req.headers.origin !== origin ||
      req.headers["content-type"] !== "application/json"
    )
      return res.writeHead(403).end();
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 32768) return res.writeHead(413).end();
    }
    if (auth) {
      if (path === "/send" || path === "/verify")
        return await auth.route(
          path.split("/").pop(),
          JSON.parse(body),
          req,
          res,
        );
      if (path === "/review" || path === "/login") throw new AccessError(403);
      if (path === "/link" && auth.link) {
        const result = await auth.link(
          await auth.user(req),
          JSON.parse(body),
          token,
        );
        if (result.message) return res.end(JSON.stringify(result));
        cookie(result.token);
        return res.end("{}");
      }
      if (path === "/resume") {
        const user = await auth.user(req);
        const session = await auth.resume(user, token, JSON.parse(body).slug);
        if (session) cookie(session.token);
        return res.end(
          JSON.stringify(
            session ? { registered: true } : { email: user.email },
          ),
        );
      }
    }
    if (path === "/signup") {
      const session = await shop.signup(
        JSON.parse(body),
        token,
        await auth?.user(req),
      );
      cookie(session.token);
      return res.end("{}");
    }
    if (path === "/review") {
      await shop.review(JSON.parse(body));
      return res.end("{}");
    }
    if (path === "/login") {
      const session = await shop.login(JSON.parse(body), token);
      cookie(session.token);
      return res.end("{}");
    }
    if (path === "/logout") {
      await auth?.logout(req, res);
      await shop.logout(token);
      cookie("");
      return res.end("{}");
    }
    if (path !== "") return res.writeHead(404).end();
    return res.end(
      JSON.stringify(
        await shop.run(
          token,
          req.headers["x-shop-session"],
          JSON.parse(body),
          user,
        ),
      ),
    );
  } catch (e) {
    if (e instanceof Conflict)
      return res.writeHead(409).end(JSON.stringify({ error: e.message }));
    if (e instanceof AccessError)
      return res.writeHead(e.status).end(JSON.stringify({ error: e.message }));
    if (auth && e.name !== "ZodError" && !e.code)
      return res.writeHead(503).end(
        JSON.stringify({
          error:
            "Unable to confirm your verification status. Please try again.",
        }),
      );
    const message =
      e.code === "42501"
        ? "Check your permissions and the business verification status."
        : e.code === "23505"
          ? "Already saved. Check the SKU or invoice."
          : e.name === "ZodError"
            ? "Check the form values."
            : "Check the stock, amount and invoice status.";
    console.warn("Local shop request failed", e.code || e.name);
    return res
      .writeHead(e.code === "42501" ? 403 : 400)
      .end(JSON.stringify({ error: message }));
  }
}

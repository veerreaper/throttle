import { createClient } from "redis";
import { gateway } from "../server.js";
import { Limiter } from "../limiter.js";
const client = createClient({
  url: process.env.REDIS_URL,
  disableOfflineQueue: true,
  socket: { reconnectStrategy: false },
});
client.on("error", () => {});
await client.connect();
const rule = {
  mode: "log",
  limit: 100,
  ms: 60000,
  by: "ip",
  failure: "closed",
};
const { app } = gateway(
  new Limiter(client, process.env.RUN_ID),
  () => rule,
  process.env.TARGET,
);
app.listen(0, "127.0.0.1", () =>
  process.send("http://127.0.0.1:" + app.address().port),
);
process.on("message", (mode) => {
  if (mode === "disconnect") {
    client.destroy();
    process.send("offline");
    return;
  }
  if (mode === "load") rule.limit = 100000;
  else rule.failure = mode;
  process.send("ready");
});
process.on("disconnect", () => {
  app.close();
  if (client.isOpen) client.destroy();
});

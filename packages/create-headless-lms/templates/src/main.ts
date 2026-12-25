// Process entry point: env → config → container → server → listen.
import { fileURLToPath } from "node:url";
import { createContainer, buildServer, closeOnSignals } from "@headless-lms/server";
import { MinioStorageAdapter } from "@headless-lms/adapter-storage-minio";
import { loadServerConfig, loadStorageConfig } from "./config.js";

const config = loadServerConfig();
const storageConfig = loadStorageConfig();
const container = await createContainer(config, {
  // One folder per integration (directory name = integration id). Compiled
  // to dist/plugins/ by the standard build, so this resolves in dev and prod.
  pluginsDir: fileURLToPath(new URL("./plugins/", import.meta.url)),
  adapters: {
    storage: storageConfig && new MinioStorageAdapter(storageConfig),
  },
});
try {
  await container.assets.auditVideoHosts();
} catch (err) {
  container.logger.error("video host audit failed", {
    err: err instanceof Error ? err : new Error(String(err)),
  });
  process.exit(1);
}
const app = await buildServer(config, container);

try {
  await app.listen({ port: config.port, host: config.host });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
closeOnSignals(app);

await container.pubsub?.start();
await container.chatHub?.start();
container.outboxRelay.start();
container.automationEngine.start().catch((err) => {
  container.logger.error("automation engine failed to start", {
    err: err instanceof Error ? err : new Error(String(err)),
  });
});

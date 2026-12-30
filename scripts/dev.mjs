import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');

async function start() {
  const buildProc = spawn(process.execPath, ['scripts/build-main.mjs'], {
    stdio: 'inherit',
  });
  await new Promise((resolve, reject) => {
    buildProc.on('exit', (code) => {
      if (code === 0) resolve(undefined);
      else reject(new Error(`build-main exited with code ${code}`));
    });
  });

  const server = await createServer();
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 5173;
  const devUrl = `http://localhost:${port}`;
  console.log(`[dev] Vite running at ${devUrl}`);

  const electronProc = spawn(electronBinary, ['.'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: devUrl,
    },
  });

  electronProc.on('exit', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
}

start().catch((err) => {
  console.error('[dev] failed:', err);
  process.exit(1);
});

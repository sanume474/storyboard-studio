const { spawn } = require('child_process');
const path = require('path');

const electronExe = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const extraArgs = process.argv.slice(2);
const child = spawn(electronExe, [path.join(__dirname, '..'), ...extraArgs], {
  stdio: 'inherit',
  env,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});

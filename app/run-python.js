// On Windows python3 is usually only a shortcut to the Microsoft Store; on Mac and Linux python may not exist.
import { spawnSync } from 'node:child_process';

const python = process.platform === 'win32' ? 'python' : 'python3';
const { error, status } = spawnSync(python, process.argv.slice(2), { stdio: 'inherit' });
if (error) throw error;
process.exitCode = status ?? 1;

import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { ApiError } from '../errors.js'

// apps/deviceos-api keeps an identical copy because it is built on its own; android-tools.test.ts compares them.
const execFileAsync = promisify(execFile)
const TOOL_TIMEOUT_MS = 60_000

export type ToolCommand = { file: string; args: string[] }
type Host = { platform: NodeJS.Platform; env: NodeJS.ProcessEnv; isFile: (file: string) => boolean }
const thisHost: Host = { platform: process.platform, env: process.env, isFile: file => existsSync(file) && statSync(file).isFile() }

const unavailable = (tool: string) => new ApiError('APK_METADATA_UNAVAILABLE', `The Android tool ${tool} is not installed or configured on this server`, 503)

/** Full paths a Windows command name may stand for. The current folder is never searched. */
function windowsCandidates(command: string, env: NodeJS.ProcessEnv): string[] {
  const names = path.win32.extname(command) ? [command] : [`${command}.exe`, `${command}.bat`]
  if (/[\\/]/.test(command)) return names.map(name => path.win32.resolve(name))
  const folders = (env.Path ?? env.PATH ?? '').split(';').map(folder => folder.trim().replace(/^"|"$/g, '')).filter(folder => path.win32.isAbsolute(folder))
  return folders.flatMap(folder => names.map(name => path.win32.join(folder, name)))
}

/**
 * How to start an Android build tool without a shell. Elsewhere the command runs as configured. On Windows apksigner is
 * a .bat, which only a shell can run, so its jar is started with Java directly and arguments are never parsed by cmd.exe.
 */
export function androidToolCommand(command: string, args: string[], host: Host = thisHost): ToolCommand {
  if (host.platform !== 'win32') return { file: command, args }
  const file = windowsCandidates(command, host.env).find(host.isFile)
  if (!file) throw unavailable(path.win32.basename(command))
  if (path.win32.extname(file).toLowerCase() === '.exe') return { file, args }
  const folder = path.win32.dirname(file), name = path.win32.basename(file, path.win32.extname(file))
  const jar = [folder, path.win32.join(folder, 'lib'), path.win32.join(folder, '..', 'framework')].map(place => path.win32.join(place, `${name}.jar`)).find(host.isFile)
  const java = host.env.JAVA_HOME ? path.win32.join(host.env.JAVA_HOME.replaceAll('"', ''), 'bin', 'java.exe') : windowsCandidates('java.exe', host.env).find(host.isFile)
  if (!jar) throw unavailable(name)
  if (!java || !host.isFile(java)) throw unavailable('java')
  return { file: java, args: ['-Xmx1024M', '-Xss1m', '-jar', jar, ...args] }
}

/**
 * Runs a tool and returns what it printed. A tool that is missing or hangs is a server fault (503). A tool that ran and
 * refused the file rejects with its own error, which the caller turns into a refusal of the APK. Neither ever counts as verified.
 */
export async function runAndroidTool(command: string, args: string[], timeout = TOOL_TIMEOUT_MS): Promise<string> {
  const start = androidToolCommand(command, args)
  try {
    return (await execFileAsync(start.file, start.args, { maxBuffer: 2 * 1024 * 1024, timeout, killSignal: 'SIGKILL', windowsHide: true, shell: false })).stdout
  } catch (error) {
    const failure = error as { code?: string | number | null; killed?: boolean }
    const tool = path.basename(command)
    if (failure.code === 'ENOENT' || failure.code === 'EACCES') throw unavailable(tool)
    if (failure.killed && failure.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new ApiError('APK_TOOL_TIMEOUT', `The Android tool ${tool} did not finish in time`, 503)
    throw error
  }
}

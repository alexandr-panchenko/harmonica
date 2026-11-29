const adapters = [
  ["MUSESCORE_BIN", "MuseScore"],
  ["AUDIVERIS_BIN", "Audiveris"],
  ["BASIC_PITCH_BIN", "Basic Pitch"],
] as const;
for (const [key, name] of adapters) {
  const bin = process.env[key];
  if (!bin) {
    console.log(`SKIP ${name}: ${key} is not configured`);
    continue;
  }
  const proc = Bun.spawnSync([bin, "--version"], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) throw new Error(`${name} adapter failed its version probe`);
  console.log(`READY ${name}: ${new TextDecoder().decode(proc.stdout).trim().split("\n")[0]}`);
}

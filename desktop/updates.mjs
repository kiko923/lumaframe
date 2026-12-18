const releases = 'https://github.com/kiko923/lumaframe/releases';

function parts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return null;
  const numbers = version.split('.').map(Number);
  return numbers.every(Number.isSafeInteger) ? numbers : null;
}

export function isNewerVersion(candidate, installed) {
  const latest = parts(candidate);
  const current = parts(installed);
  if (!latest || !current) return false;
  const difference = latest.findIndex((part, index) => part !== current[index]);
  return difference !== -1 && latest[difference] > current[difference];
}

export async function checkForUpdate(currentVersion, request = fetch) {
  try {
    const response = await request(`${releases}/latest/download/version.json`, {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const { version, notes } = await response.json();
    if (!isNewerVersion(version, currentVersion)) return null;
    return {
      currentVersion,
      version,
      notes: Array.isArray(notes)
        ? notes.filter(note => typeof note === 'string' && note.trim()).slice(0, 5).map(note => note.slice(0, 160))
        : [],
      downloadUrl: `${releases}/download/v${version}/LumaFrame-${version}-Windows-x64-Setup.exe`,
    };
  } catch {
    // A failed background check should never interrupt startup.
    return null;
  }
}

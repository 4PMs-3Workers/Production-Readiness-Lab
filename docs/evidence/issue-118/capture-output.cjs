const fs = require('node:fs');
const path = require('node:path');

function reserveEvidenceDirectory(root, phase, requestedDirectory) {
  if (!['before', 'after'].includes(phase)) throw Error('Expected before or after');
  if (requestedDirectory !== undefined) {
    if (typeof requestedDirectory !== 'string' || !requestedDirectory.trim())
      throw Error('READABILITY_EVIDENCE_DIR must be a nonempty new directory');
    const output = path.resolve(requestedDirectory);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    try {
      // Exclusive reservation also rejects an empty or concurrently reserved directory.
      fs.mkdirSync(output);
    } catch (error) {
      if (error.code === 'EEXIST')
        throw Error(`Refusing to reuse evidence directory: ${output}. Choose a new path.`);
      throw error;
    }
    return output;
  }
  const parent = path.join(root, 'build', 'readability-captures');
  fs.mkdirSync(parent, { recursive: true });
  return fs.mkdtempSync(path.join(parent, `${phase}-`));
}

module.exports = { reserveEvidenceDirectory };

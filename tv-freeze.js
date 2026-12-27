// Owner, 27.12 (request 255): extension 5's updating (recording the channels,
// filling holes, publishing hours, warming the sources) is switched off until
// he says otherwise. What is already in Yemot stays and plays; live listening
// still works. To resume: set TV_FROZEN=off (or change the default here).
export const tvFrozen = (env = process.env) => String(env.TV_FROZEN || 'off').toLowerCase() !== 'off';

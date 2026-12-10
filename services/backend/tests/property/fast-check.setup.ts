import fc from 'fast-check';

// PBT-08: toda execução usa uma seed registrada. Para reproduzir uma falha: FC_SEED=<seed> npm test
const seed = process.env.FC_SEED ? Number(process.env.FC_SEED) : Date.now() % 2_147_483_647;
fc.configureGlobal({ seed, numRuns: Number(process.env.FC_NUM_RUNS ?? 200) });
// eslint-disable-next-line no-console
console.info(`[fast-check] seed=${seed}`);

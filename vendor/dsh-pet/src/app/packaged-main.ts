/** Packaged trial entry; the carrier sets its isolated DSH_HOME before loading. */
process.env.DSH_PET_TRIAL = '1';
await import('./main.ts');

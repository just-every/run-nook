/** Exercise each scenario in the case, using the name to identify any failure. */
export async function runCases(context, scenarios) {
  const failures = [];
  for (const [name, run] of scenarios) {
    try {
      await run(context);
    } catch (cause) {
      failures.push(new Error(name, { cause }));
      context.diagnostic(name);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, 'Multiple scenarios failed');
}

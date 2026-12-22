import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { dataResources, imageId, recordStack } from './aws-deployment.mjs';

// Legacy stacks store an SSM path. Reusing the path would resolve today's AMI.
export function updateParameter({ ParameterKey, ParameterValue, ResolvedValue }) {
  if (ParameterKey === 'Image')
    return { ParameterKey, ParameterValue: imageId(ResolvedValue ?? ParameterValue) };
  return { ParameterKey, UsePreviousValue: true };
}

// Only in-place changes can preserve the manifest's physical ownership guarantees.
export function updateStack({ update: layer, approve }, saved, aws, persist, log, body) {
  const expected = saved.stacks[layer];
  if (!expected) throw Error('Missing stack record');
  const id = expected.id;
  const cf = (action, ...args) => aws('cloudformation', action, '--stack-name', id, ...args);
  function inspect(updated) {
    const [stack] = cf('describe-stacks').Stacks;
    const rows = cf('list-stack-resources').StackResourceSummaries;
    const checked = { ...saved, stacks: {} };
    recordStack(checked, layer, id, stack, rows, updated);
    const actual = checked.stacks[layer];
    if (layer === 'core') actual.data = dataResources(rows, aws);
    if (!isDeepStrictEqual(actual, updated ? { ...expected, updated } : expected))
      throw Error('Inventory changed');
    return stack;
  }
  const stack = inspect(expected.updated);
  let arn = approve;
  if (!arn) {
    const params = stack.Parameters.map(updateParameter);
    arn = cf(
      'create-change-set',
      '--change-set-type',
      'UPDATE',
      '--change-set-name',
      'review-' + randomUUID(),
      '--template-body',
      JSON.stringify(body),
      '--parameters',
      JSON.stringify(params),
      '--capabilities',
      'CAPABILITY_NAMED_IAM',
    ).Id;
    log('Review change set', arn);
    aws(
      'cloudformation',
      'wait',
      'change-set-create-complete',
      '--stack-name',
      id,
      '--change-set-name',
      arn,
    );
  } else if (saved.review?.arn !== arn || saved.review.layer !== layer)
    throw Error('Expected the reviewed change set ARN');
  const describe = () => cf('describe-change-set', '--change-set-name', arn);
  const plan = describe();
  if (
    plan.StackId !== id ||
    plan.ChangeSetId !== arn ||
    plan.Status !== 'CREATE_COMPLETE' ||
    plan.ExecutionStatus !== 'AVAILABLE' ||
    !plan.Changes?.length
  )
    throw Error('Change set unavailable');
  log(JSON.stringify(plan.Changes, null, 2));
  if (
    plan.Changes.some(
      ({ ResourceChange: r }) => r?.Action !== 'Modify' || r.Replacement !== 'False',
    )
  )
    throw Error('Only in-place modifications are supported');
  if (!approve) {
    saved.review = { arn, layer };
    persist();
    log('After review repeat with --approve', arn);
    return;
  }
  cf('execute-change-set', '--change-set-name', arn);
  aws('cloudformation', 'wait', 'stack-update-complete', '--stack-name', id);
  if (describe().ExecutionStatus !== 'EXECUTE_COMPLETE') throw Error('Check change set execution');
  const updated = cf('describe-stacks').Stacks[0].LastUpdatedTime;
  if (!updated || updated === expected.updated) throw Error('Missing update timestamp');
  inspect(updated);
  expected.updated = updated;
  delete saved.review;
  persist();
  log('Updated', id);
}

import { randomBytes } from 'node:crypto';

export function createDeployment({ account, region, project, stage }) {
  const prefix = [project, stage, randomBytes(6).toString('hex')].join('-');
  if (
    prefix.length > 40 ||
    ![project, stage].every((s) => typeof s === 'string' && /^[a-z][a-z0-9-]*$/.test(s))
  )
    throw Error('Use lowercase project and stage slugs totaling at most 26 characters.');
  const target = [account, region, project, stage].join('/');
  return { target, prefix, tags: { Deployment: target, DeploymentPrefix: prefix }, stacks: {} };
}

// The caller must supply the ARN returned by CreateStack, never one discovered by name.
export function recordStack(manifest, layer, createdId, stack, rows) {
  if (manifest.stacks[layer]) throw Error('Refusing to overwrite a recorded stack');
  const [account, region] = manifest.target.split('/');
  const name = manifest.prefix + '-' + layer;
  if (
    !createdId.startsWith(
      'arn:aws:cloudformation:' + region + ':' + account + ':stack/' + name + '/',
    ) ||
    stack.StackId !== createdId ||
    stack.StackName !== name ||
    stack.StackStatus !== 'CREATE_COMPLETE' ||
    !stack.Tags?.some((t) => t.Key === 'Deployment' && t.Value === manifest.target) ||
    !stack.Tags?.some((t) => t.Key === 'DeploymentPrefix' && t.Value === manifest.prefix) ||
    !stack.CreationTime ||
    stack.LastUpdatedTime ||
    stack.ParentId
  )
    throw Error('Expected a newly created deployment stack');
  manifest.stacks[layer] = {
    id: createdId,
    created: stack.CreationTime,
    resources: inventory(rows),
  };
}

export function inventory(rows) {
  if (!rows.length) throw Error('Empty stack inventory');
  return rows
    .map((r) => {
      if (
        !r.LogicalResourceId ||
        !r.PhysicalResourceId ||
        !r.ResourceType ||
        r.ResourceStatus === 'DELETE_COMPLETE' ||
        r.ResourceType.startsWith('Custom::') ||
        [
          'AWS::CloudFormation::Stack',
          'AWS::CloudFormation::CustomResource',
          'AWS::CloudFormation::StackSet',
        ].includes(r.ResourceType)
      )
        throw Error('Unsupported or incomplete resource');
      return [r.LogicalResourceId, r.ResourceType, r.PhysicalResourceId];
    })
    .toSorted(([a], [b]) => a.localeCompare(b));
}

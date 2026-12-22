# Test the template on AWS

This is a sandbox runbook for the first live rehearsal. Verify a complete deploy, repeat release and purge before using the template for a real workload.

Run `npm run test:aws:offline` manually to check deployment and teardown safeguards with fake AWS clients. These tests need no AWS credentials. CI never runs the offline AWS suite, provisions infrastructure or invokes teardown. [Automatic application releases](#automatic-releases-from-main) are optional.

## Before spending

Use a fresh AWS account with a budget alert and an unused hostname in a delegated Cloudflare zone. Confirm the budget recipients, regional service access, available credits and limits. Alerts do not cap spending. Record the resources already in the account. Include a separate, similarly named test resource to verify isolation.

Use Node 22.22.2 or later in the 22 series, Bash, OpenSSL, a local Docker daemon with linux/amd64 support, AWS CLI v2 and its Session Manager plugin on macOS or Linux. Run from a trusted checkout with a temporary non-root profile. Clear ambient AWS credential variables. For a compatible profile, use [AWS browser login](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html). Keep credentials out of the repo.

The operator must be able to manage the three CloudFormation stacks and their EC2/VPC, RDS, Secrets Manager, ECR, IAM and S3 resources. Include instance role creation and PassRole, first-use service-linked roles, public AMI parameter lookup, ECR push, secret reads, SSM remote-host port forwarding and Run Command. These are privileged operations. The host has a separate role. Manual deployment requires no GitHub role or Cloudflare credentials.

## One-command disposable rehearsal

After the account and budget checks above, run `npm ci` and install Playwright Chromium with `npx playwright install chromium`. Use a dedicated test zone and a temporary AWS profile. Provide `CF_ZONE_ID` and a zone-scoped `CF_API_TOKEN` with Zone Read and DNS Edit through your secret manager. Do not put a token in arguments, a manifest or the checkout. Keep one operator per deployment.

```bash
args=(--profile sandbox --account 123456789012 --region us-east-1
      --project demo --stage test --disposable --domain sandbox.example.com)
npm run rehearse:aws -- "${args[@]}" --plan
npm run rehearse:aws -- "${args[@]}"
```

Only the second command provisions resources, incurs charges, writes DNS and creates a synthetic user and task. It opts into the existing `--yes` deployment mode. Explicit account, STS, stack ownership and manifest checks still apply. The launcher selects a compatible Node 22 from PATH, nvm or a `NODE22_BIN` directory, then falls back to npm exec with Node 22.24.0, which may download that runtime. Normal deploy and teardown commands keep their existing prompts and protections.

The runner accepts only `sandbox.<zone>` on an active zone. It refuses existing or wildcard records and verifies the new Elastic IP against the recorded host before creating a DNS-only A record with Auto TTL. It saves the record in `dns` in the private manifest. It checks authoritative DNS before local resolution to avoid caching an absent name. Allow about 40 minutes for negative caches plus resolver timeouts. A failed run may leave billable resources. If a DNS write succeeded but its ID was not saved, stop and reconcile ownership manually. Never adopt an existing record by name. A retry with the same manifest repeats the rehearsal and may add another synthetic user.

The browser signs out and in, then checks the same task URL after the second release. The runner samples public health every few seconds, checks the release transition and stack inventory, and collects bounded memory and container observations on the verified test host. Missing overlap or a failed probe fails the rehearsal even if deployment succeeded. This does not test OOM recovery. Check unrelated production health and account inventory independently.

Review the teardown preview and obtain approval separately. Match the saved record ID and address before removing DNS. Wait out its observed TTL and confirm the address no longer resolves before purging. This command never deletes DNS or infrastructure.

## Deploy a disposable test

Replace the account, profile and hostname below. Keep the shell variables for teardown.

```bash
npm ci
account=123456789012
domain=test.example.com
state="$HOME/.config/ts-service-template/$account/us-east-1/demo/test.json"
target=(--profile sandbox --account "$account" --region us-east-1 --project demo --stage test --manifest "$state")
deploy=("${target[@]}" --domain "$domain" --disposable)

npm run deploy:aws -- "${deploy[@]}" --plan
npm run deploy:aws -- "${deploy[@]}"
```

The plan reads caller identity, regional PostgreSQL options and regional CloudFormation stack tags. If a stack with this deployment target is missing from the local inventory, restore the original manifest before retrying. This check does not serialize simultaneous first deployments. It cannot guarantee every permission or quota. A fresh plan generates an illustrative suffix without storing it. The deployment prompts for the account number, builds and tests a production image with disposable local PostgreSQL 18, then saves the actual prefix and stack IDs privately. Charges start with provisioning. Keep the manifest outside Git, back it up securely and never edit it to adopt existing stacks. Use one operator at a time.

**Disposable mode is destructive.** Only stage `test` accepts it. It disables RDS deletion protection, uses one day of backups and configures CloudFormation to delete the database without a final snapshot, empty the private image repository and delete the secrets on stack deletion. These settings apply even if stacks are deleted outside the script. Keep unrelated data out of all deployment resources.

| Stack                            | Resources                                                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Core](../infra/core.json)       | Dedicated VPC, S3 gateway endpoint, public subnet, two private subnets, Elastic IP, t3.small with encrypted 30 GiB disk, private encrypted Single-AZ PostgreSQL 18 db.t4g.micro with 20 GiB gp3, ECR, instance role and generated secrets |
| [Storage](../infra/storage.json) | Private encrypted S3 bucket with public access blocked and a policy denying insecure transport                                                                                                                                            |
| [Access](../infra/access.json)   | Host access to three deployment secrets and objects under app/ in that bucket                                                                                                                                                             |

The runner uses the host as a temporary [SSM tunnel](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html) to initialize API and migration roles over verified TLS. The master secret stays with the provisioning identity. The runner generates salted SCRAM-SHA-256 verifiers locally so bootstrap SQL contains no plaintext role passwords. Restrict database log access because verifiers are still sensitive. The host retrieves deployment secrets and probes S3. The API and web containers use a private Docker bridge per release with IMDSv2 required and a response hop limit of one. The API receives its own database URL and auth secret. FILE_BUCKET identifies the bucket only. A fork that needs direct AWS calls must provide separate scoped workload credentials. Only HTTP and HTTPS are open publicly. There is no NAT gateway, queue or Lambda.

## Connect Cloudflare manually

When the command prints the Elastic IP, add the appropriate records in [Cloudflare DNS](https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/). Choose DNS only and Auto TTL. Preserve all unrelated records. Resolve conflicting A, AAAA or CNAME records before proceeding.

| Requested hostname                | Type  | Name in example.com | Content            |
| --------------------------------- | ----- | ------------------- | ------------------ |
| test.example.com                  | A     | test                | Printed Elastic IP |
| example.com instead               | A     | @                   | Printed Elastic IP |
| Optional `--www` with example.com | CNAME | www                 | example.com        |

The command waits about ten minutes for local DNS resolution to show just that IPv4 address and no IPv6 answer. Check authoritative DNS independently. On timeout, rerun the same command after propagation. Existing infrastructure continues to incur charges.

The [host release](../infra/host.sh) pulls by digest, tests S3 write/read/delete with a temporary object, runs migrations while the previous release serves traffic and checks API database connectivity. Caddy obtains TLS certificates and routes the web and API on one origin. The runner verifies public HTTPS, /health and the optional www redirect. Both versions must fit on the host during cutover. Check peak memory during the rehearsal. Record the URL, image digest, elapsed time and any manual repairs.

## Verify and repeat

1. Open the URL in a browser. Verify the redirect from HTTP, sign up and create a task. Sign out and sign in again. Check the task persists.
2. Confirm the bucket is private. If testing a separate object, record its checksum and remove only that object after the second release.
3. Make a visible text change on the test checkout. Repeat the same deploy command. Verify the new page and digest, existing login and task, unchanged IP, bucket, host, database and stack IDs. No further DNS changes should be needed.
4. A repeat release reuses existing infrastructure. It does not update CloudFormation templates. For a failed migration inspect the logged SSM command ID, fix the problem and rerun. To restore compatible code, redeploy the previous revision. There is no automatic schema rollback.

### Release and recovery

The migration runner applies every pending migration before starting the new containers. Developers are responsible for backward compatibility with the running version. The runner does not check it. Add new columns first, switch readers and writers in a later release, then remove obsolete columns only once the rollback version no longer uses them. Avoid long table locks.

The host starts the inactive API and SSR pair after migrations finish. Each pair has its own Docker network and local ports (blue 3000/5173, green 3001/5174). Caddy proxies `/api`, `/trpc`, their subpaths and `/health` to the API. All other paths go to SSR. The CLI checks the public health response and HTML for the new release ID before sending a second SSM command to confirm. Keep the CLI running. Without confirmation within four minutes of switching, the host restores the previous Caddy configuration or removes the unverified first deployment. After confirmation it allows 15 seconds for requests to finish, then stops the old web and API containers with a 30-second timeout each.

On first launch Caddy starts with automatic restarts disabled. If the deployment process dies before confirmation, Caddy stops serving within five minutes. Retry the same command to remove the interrupted first proxy and start over. After confirmation the host enables restarts and atomically replaces the temporary symlink with the committed configuration. If old containers fail to stop or cleanup fails, the new release stays active. Inspect the SSM command for warnings and check the inactive containers and network.

If rollback itself fails, inspect the SSM invocation, both container pairs and `/opt/service/edge/Caddyfile` before retrying. A host failure can interrupt both versions. Keep authentication and example task checks in application tests. The deployment requires only migrations, database connectivity, API health and rendered HTML.

### Known limitation: memory pressure during cutover

**Automatic rollback is not guaranteed if the host runs out of memory (OOM).** Both API and SSR pairs briefly share the default 2 GiB `t3.small`. The deploy script neither checks available memory nor limits container memory. Linux may kill the serving application, Caddy or the deployment script. The new containers can also restart repeatedly before verification. An outage or incomplete cutover may require manual recovery, even after a reboot.

We expect to revisit this before production use. Measure peak memory under representative load during the sandbox rehearsal. Deferred work includes container memory limits, a pre-deployment capacity check, delaying automatic restarts until promotion, restoring the last confirmed release on boot and evaluating a small swap file.

## Automatic releases from main

**Off by default.** A merge or direct push to `main` can release one existing installation after static checks, API and web tests, browser tests, the Docker smoke test and Caddy checks pass. Pull requests never deploy. Keep the optional deploy job out of required pull request checks.

### 1. Complete a persistent deployment manually

Use an unused hostname and a new project/stage. For example, after setting up your local profile, replace the sample values below and follow the DNS instructions above.

```bash
npm run deploy:aws -- --profile production --account 123456789012 \
  --region us-east-1 --project demo --stage prod --domain app.example.com
```

Copy the JSON after `Optional GitHub DEPLOY_TARGET` from the successful run. It contains the account, region, prefix, hostname, www setting, EC2 instance ID, database endpoint and public IP. Keep the full manifest private on the provisioning machine. Disposable test deployments do not produce a target because purging requires an inventory of every published digest.

### 2. Authorize one repository and one host

Protect `main` and review workflow changes first. **SSM can execute commands as root on this host.** Anyone who can change trusted code on `main` can control the application and access its runtime secrets.

In IAM, [configure GitHub's OpenID Connect provider](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) with audience `sts.amazonaws.com`. Reuse the provider if already present. Create a dedicated IAM role with the following trust policy. Replace `ACCOUNT` and the example subject with the [exact subject for your repository](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims). Repositories using the older format use `repo:OWNER/REPO:ref:refs/heads/main`. Match only the applicable form, without wildcards.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::ACCOUNT:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:OWNER@OWNER-ID/REPO@REPO-ID:ref:refs/heads/main"
        }
      }
    }
  ]
}
```

Attach this permissions policy, replacing `REGION`, `ACCOUNT`, `PREFIX` and `INSTANCE` with values from the target JSON. The role can [publish to one ECR repository](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-push-iam.html), run the host script and confirm the release. Listing command invocations is regional. Keep CloudFormation, IAM administration and direct database secret access out of the role.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["ecr:GetAuthorizationToken", "ssm:ListCommandInvocations"],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "REGION" } }
    },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage",
        "ecr:DescribeImages"
      ],
      "Resource": "arn:aws:ecr:REGION:ACCOUNT:repository/PREFIX"
    },
    {
      "Effect": "Allow",
      "Action": "ssm:SendCommand",
      "Resource": [
        "arn:aws:ssm:REGION::document/AWS-RunShellScript",
        "arn:aws:ec2:REGION:ACCOUNT:instance/INSTANCE"
      ]
    }
  ]
}
```

### 3. Enable releases

In the destination repository, open **Settings → Secrets and variables → Actions → Variables**. Add these repository variables in order.

| Variable              | Value                              |
| --------------------- | ---------------------------------- |
| `AWS_DEPLOY_ROLE_ARN` | ARN of the dedicated role          |
| `DEPLOY_TARGET`       | Complete one-line JSON from step 1 |
| `DEPLOY_ENABLED`      | `true` to enable releases          |

No long-lived AWS keys are needed. Setting the flag alone does not start a release. On the next push to `main`, check **Actions → ci → deploy** for the verified URL and image digest. The Docker job uploads the tested image for one day. The release job checks the image ID and current branch tip, assumes the role, pushes to ECR and uses the same migrations, Caddy switch and public verification as a manual release. Release history is in Actions and ECR. CI cannot update your local manifest.

A newer push waits for an active main run. A superseded commit fails the branch-tip check before AWS authentication. To retry, rerun all jobs for the current tip. For a code rollback, revert the change on `main` and let CI run again. Applied migrations remain in place.

**To disable**, set `DEPLOY_ENABLED` to `false` or remove it. Let any in-flight release finish before manual work. Before decommissioning, revoke the dedicated role and remove the target variables. The role is managed separately from the deployment stacks. See [memory limits during cutover](#known-limitation-memory-pressure-during-cutover) before using this on a small host.

## Review an infrastructure change

Normal releases leave the templates alone. For an existing deployment, edit one template and create a CloudFormation change set for that layer (`core`, `storage` or `access`). The first command records the proposed change set ARN. Read the changes and inspect the template before approving the exact ARN.

```bash
npm run deploy:aws -- "${deploy[@]}" --update access
npm run deploy:aws -- "${deploy[@]}" --update access --approve "$reviewed_arn"
```

Initial provisioning resolves the Amazon Linux 2023 public parameter once and saves the AMI ID in the manifest before creating the core stack. Core updates keep that ID. For older stacks the runner uses the previously resolved ID from CloudFormation. Host replacement requires separate planning.

Updates reuse existing parameters and permit only in-place modifications. They can still interrupt service. The CLI refuses additions, removals and possible replacements. It checks the original physical inventory before and after execution and saves the approved update timestamp. If execution is interrupted, inspect stack events and verify ownership before proceeding. Keep the manifest backed up.

## Teardown and independent audit

Stop writes and releases. Remove only the DNS records created for this test. Allow cached answers to expire before releasing the IP. Preview first.

```bash
npm run teardown:aws -- "${target[@]}" --purge
```

Check every printed resource against your baseline. For deletion repeat that exact command with the printed `--confirm` value. The value includes the account, region, project, stage and random prefix. S3 must be empty. The script does not recursively delete bucket contents.

The prefix makes the resources searchable. The script checks stack tags, original ARNs, creation times, resource types and physical IDs, then rechecks before deleting each stack in access, storage, core order. It also pins the EC2 root disk and RDS resource ID. Purge stops on extra disks, nonempty buckets, pending multipart uploads or unrecorded ECR image digests. It skips absent stacks. CloudFormation inventories alone cannot detect every external dependency or out-of-band replacement. Never attach unrelated resources or share these stacks. Stop on any unexplained change. For interrupted creation retry deployment with the same manifest. For rollback, partial stack deletion or a missing manifest inspect stack events and resource ownership before taking further action.

Compare the account to its baseline independently. Check EC2, volumes, addresses, VPCs and endpoints, RDS instances, snapshots and backups, S3, ECR, secrets, IAM roles and stack events. Confirm the unrelated resource is unchanged. Track pending deletion and review billing after usage data arrives. A completed delete request alone does not prove zero continuing cost. Archive the manifest after the audit and use a new path for a new installation.

### Retention outside the disposable test

Without `--disposable`, backups default to seven days. Pass `--backup-days 1` explicitly if the account requires it. Teardown without `--purge` retains S3, ECR and standalone secrets and requires an RDS snapshot. After verifying recovery options, the operator must disable RDS deletion protection separately before confirming teardown. Retained data may continue to cost money. Purge cannot convert an existing protected environment to disposable mode.

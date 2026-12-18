# Test the template on AWS

This is a sandbox runbook for the first live rehearsal. Run `npm run test:aws:offline` to check deployment and teardown safeguards with fake AWS clients. These tests need no AWS credentials and run separately from `npm test` on pull requests that change deployment scripts or infrastructure. Verify a complete deploy, repeat release and purge before using them for a real workload. No deployment runs on push.

## Before spending

Use a fresh AWS account with a budget alert and an unused hostname in a delegated Cloudflare zone. Confirm the budget recipients, regional service access, available credits and limits. Alerts do not cap spending. Record the resources already in the account. Include a separate, similarly named test resource to verify isolation.

Use Node 22.22.2 or later in the 22 series, Bash, OpenSSL, a local Docker daemon with linux/amd64 support, AWS CLI v2 and its Session Manager plugin on macOS or Linux. Run from a trusted checkout with a temporary non-root profile. Clear ambient AWS credential variables. For a compatible profile, use [AWS browser login](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html). Keep credentials out of the repo.

The operator must be able to manage the three CloudFormation stacks and their EC2/VPC, RDS, Secrets Manager, ECR, IAM and S3 resources. Include instance role creation and PassRole, first-use service-linked roles, public AMI parameter lookup, ECR push, secret reads, SSM remote-host port forwarding and Run Command. These are privileged operations. The host has a separate role. No GitHub role or Cloudflare credentials are required.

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

The runner uses the host as a temporary [SSM tunnel](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html) to initialize API and migration roles over verified TLS. The master secret stays with the provisioning identity. The host retrieves deployment secrets and probes S3. The API and web containers use a private Docker bridge per release with IMDSv2 required and a response hop limit of one. The API receives its own database URL and auth secret. FILE_BUCKET identifies the bucket only. A fork that needs direct AWS calls must provide separate scoped workload credentials. Only HTTP and HTTPS are open publicly. There is no NAT gateway, queue or Lambda.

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

If rollback itself fails, inspect the SSM invocation, both container pairs and `/opt/service/edge/Caddyfile` before retrying. A host failure can interrupt both versions. Keep authentication and example task checks in application tests. The deployment requires only migrations, database connectivity, API health and rendered HTML.

### Known limitation: memory pressure during cutover

**Automatic rollback is not guaranteed if the host runs out of memory (OOM).** Both API and SSR pairs briefly share the default 2 GiB `t3.small`. The deploy script neither checks available memory nor limits container memory. Linux may kill the serving application, Caddy or the deployment script. The new containers can also restart repeatedly before verification. An outage or incomplete cutover may require manual recovery, even after a reboot.

We expect to revisit this before production use. Measure peak memory under representative load during the sandbox rehearsal. Deferred work includes container memory limits, a pre-deployment capacity check, delaying automatic restarts until promotion, restoring the last confirmed release on boot and evaluating a small swap file.

### Review an infrastructure change

Normal releases leave the templates alone. For an existing deployment, edit one template and create a CloudFormation change set for that layer (`core`, `storage` or `access`). The first command records the proposed change set ARN. Read the changes and inspect the template before approving the exact ARN.

```bash
npm run deploy:aws -- "${deploy[@]}" --update access
npm run deploy:aws -- "${deploy[@]}" --update access --approve "$reviewed_arn"
```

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

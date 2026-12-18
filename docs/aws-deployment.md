# One-command AWS deployment for ts-service-template

**Proposal for new forks.** Add a local TypeScript command to the template. Keep CloudFormation as the infrastructure source of truth and run the application on EC2. A successful run means the web app and API are live over HTTPS, the database is migrated and the app can access its private bucket.

**Status** — Deployment is proposed. The [teardown script](#teardown) is available for testing against the stack contract below.

## What the owner runs

From a trusted checkout with dependencies installed and an authenticated AWS profile, run the proposed command.

```sh
npm run deploy:aws -- --profile acme --account 123456789012 --domain example.com
```

Default to the repository slug, prod and us-east-1. Allow explicit project, stage and region overrides. Show the derived names, actual caller, target, proposed resources, replacement risks and billable services before one interactive confirmation. Support a read-only `--plan` and an explicit `--yes` for reviewed runs. Neither bypasses identity or data protection checks. Print the URL, image digest, stack names, bucket, IP and verification results. Never print credentials.

**One-time setup** — The owner activates the account, secures root with MFA and signs in locally with a non-root provisioning identity. Prefer a temporary role session. An existing IAM user can use [AWS CLI browser login](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html) with the required sign-in permissions and CLI v2.32+ via `aws login --profile acme`. Sign-in permission alone does not grant provisioning rights. No access keys in chat, source control or GitHub. Account creation and domain registration are outside the command.

## Hosting and Cloudflare DNS

The purchased hostname is the public URL. AWS serves the site. A visitor to `https://example.com` connects to the EC2 Elastic IP. [Caddy](https://caddyserver.com/docs/automatic-https) redirects HTTP to HTTPS, obtains and renews the certificate, and forwards requests to the web server or API on that host. Both share one origin. S3 holds private application files. Neither S3 nor the database needs a public DNS record.

**Before provisioning**, use public DNS to check the domain’s nameserver delegation. If delegation is pending, show the [Cloudflare nameserver setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/) and identify the registrar step. Preserve existing mail and other records. Do not switch nameservers automatically.

**Manual Cloudflare setup.** As soon as CloudFormation returns the Elastic IP, print the zone, intended URL and this table populated with the actual IP. For `--domain example.com --www` the output would look like this, using a documentation IP.

| Type  | Name | Content     | Proxy status | TTL  |
| ----- | ---- | ----------- | ------------ | ---- |
| A     | @    | 192.0.2.10  | DNS only     | Auto |
| CNAME | www  | example.com | DNS only     | Auto |

By default print only the A record. For `--domain app.example.com` in the example.com zone, use `app` instead of `@`. Derive the name relative to the actual zone, including nested subdomains. Offer `--www` only for an apex deployment. Configure Caddy to serve a certificate for both names and permanently redirect www to the canonical HTTPS URL, preserving path and query. A CNAME alone does not redirect the browser.

The owner opens [Cloudflare DNS Records](https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/) for the displayed zone and adds the missing records manually. Keep matching entries and review conflicting A, AAAA or CNAME records before changing a live hostname. Select [DNS only](https://developers.cloudflare.com/dns/proxy-status/) so traffic reaches Caddy directly. This exposes the public origin IP. The command never requires Cloudflare credentials or writes DNS records.

Continue setup while DNS propagates. Check authoritative and public resolution against the expected IP, including any stale IPv6 answers. If pending, print the remaining records and exact rerun command. Reuse the existing IP and infrastructure on retry. Report the site live only after HTTPS, the optional www redirect and application checks pass. Provisioning and certificate issuance take time.

## Default stack

| Layer   | First version                                                                                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network | Dedicated VPC, internet gateway, public host subnet, two private DB subnets in different availability zones, S3 gateway endpoint. No NAT gateway.                                                 |
| Compute | One Amazon Linux 2023 t3.small, encrypted 30 GiB volume, Elastic IP, IMDSv2, Docker and Systems Manager. Public ports 80 and 443 only. Caddy terminates TLS and persists certificates.            |
| Data    | Private Single-AZ RDS PostgreSQL 18, db.t4g.micro, encrypted 20 GiB gp3. Allow 5432 only from the host security group. Enable deletion protection and snapshots on deletion or replacement.       |
| Storage | Generated unique S3 bucket, encryption, public access blocked, TLS required, retained on deletion. Scope app access to its object prefix. No browser CORS unless the app requests direct uploads. |
| Release | Private ECR repository, immutable image references, API and TanStack Start web processes from one image. Run migrations as a separate one-shot container.                                         |

Keep the small single-host footprint explicit. Host replacement can interrupt service and Single-AZ RDS has no standby. Budget for compute, disks, public IPv4, database, backups, secrets, registry, object storage and transfer. Offer an optional budget alert email. Alerts do not cap charges. Do not promise free operation.

## Command workflow

1. **Preflight before spending.** Check Node 22, npm dependencies, Docker with linux/amd64 builds, AWS CLI, Session Manager plugin and psql 18. Pin the profile and region for every call, reject conflicting ambient credentials and compare STS account with the independently supplied account. Check two AZs, instance offerings, available quotas where readable and orderable PostgreSQL 18 minors for the chosen class. Select the latest compatible minor on creation and reuse the deployed version on reruns. Default to seven days of backups. Require an explicit backup override if restricted. Never silently change class, price tier or retention. Build and smoke-test locally before creating infrastructure.
2. **Provision.** Generate the [deployment prefix](#shared-account-ownership) once and reuse it on every release. Reject unrelated stacks and mismatched secrets. Apply core, storage and access CloudFormation change sets in order, passing outputs directly. Skip empty changes. Block destructive data changes. Wait for stack completion, EC2 checks, SSM registration and Docker readiness. Show failed stack events and stop on rollback. Keep project settings in a non-secret config and discover live resource IDs from stack outputs.
3. **Initialize PostgreSQL.** Open a temporary [SSM port forward](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html) to RDS on a free local port, verify TLS against the real RDS hostname and regional CA, and close the session on success, failure or interruption. Only the provisioner reads the [RDS-managed master secret](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html). Generate separate migrator, API and Better Auth secrets once. Bind them to the database identity. Reconcile roles and default grants without resetting passwords. Leave optional app schemas to an explicit hook.
4. **Release locally.** Push the tested image to ECR and deploy by digest via SSM under a host lock. Run migrations before replacing running containers. On migration failure keep the old processes running and report the migration error. Route /health, /api/auth/* and /trpc to the API, everything else to the web server. Set APP_ORIGIN to the public HTTPS URL and API_ORIGIN to the API address reachable from SSR. Inject FILE_BUCKET and AWS_REGION. Verify storage independently of the example UI.
5. **Verify and resume.** Check local readiness, public HTTPS root and /health, an API-role query against a migrated table and a temporary S3 write/read/delete using runtime permissions. Fail on any missing check. Persist the last healthy digest for explicit application rollback. Never reverse migrations automatically. Reconcile on retry, including after interrupted DNS setup, without duplicating resources or rotating credentials. Offer a release-only path for subsequent code updates.

## Teardown

Preview with an authenticated AWS CLI profile. This script targets only stacks following the proposed layout. It cannot clean up an older deployment with different names or tags.

```sh
npm run teardown:aws -- --profile sandbox --account 123456789012 \
  --region us-east-1 --project demo --stage test --manifest "$HOME/.config/deployments/demo-test.json"
```

The preview reads stack resources and protection settings. Save the inventory for follow-up. Before deleting, stop releases and writes, verify backups, remove the matching Cloudflare records manually and let cached DNS expire before releasing the IP. Review and [disable RDS deletion protection](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_DeleteInstance.html) only for the database being retired. Rerun the preview, then append `--confirm 123456789012/us-east-1/demo/test/demo-test-a1b2c3d4e5f6` (use the exact value from the preview) to the same command to delete. This terminates the host and removes its local disk.

The runner waits for access, storage and core deletion in that order. On failure, inspect stack events, restore protection if postponing teardown and preview again before retrying. Missing stacks are skipped. Check the final RDS snapshot, retained buckets, ECR images and independently created secrets for ongoing charges. Purging retained data is a separate decision.

### Shared account ownership

Use [createDeployment](../scripts/aws-deployment.mjs) once per installation. It generates a prefix such as `demo-test-a1b2c3d4e5f6`. Use lowercase letter-led project and stage slugs with digits and hyphens, up to 26 characters combined. Persist the record privately outside Git before provisioning. Reuse it for retries and releases. Never reconstruct it by searching AWS for a prefix.

- Name stacks `<prefix>-core`, `<prefix>-storage` and `<prefix>-access`. Prefix bucket, repository, secret, role and database instance names where supported. Apply the helper's `Deployment` and `DeploymentPrefix` tags explicitly wherever supported. Use a prefixed Name tag for resources such as EC2 instances, VPCs and subnets whose IDs are assigned by AWS.
- Use standalone JSON templates and dedicated resources. Never import existing resources, attach deletion hooks or share volumes, buckets, security groups or roles with other applications. Record the exact ARN from each successful CreateStack response. After creation completes, call `recordStack` with that ARN, the stack description and every page of resource summaries combined. Save the updated manifest atomically after each stack. Store no credentials in it.
- Teardown compares the account, region, prefix, tags, creation time, ARN and every logical ID, type and physical ID before submitting any deletes. It checks again before each [DeleteStack](https://docs.aws.amazon.com/cli/latest/reference/cloudformation/delete-stack.html) using the saved ARN. The prefix is for identification only. Restrict the teardown role's DeleteStack permission to these exact ARNs. No wildcard deletion or automatic adoption.
- Keep the manifest trusted. This first version requires complete records and unchanged stacks. Missing manifests, infrastructure updates, partial creations and failed deletions need review. Application-only releases leave the stack inventory unchanged. Suspend concurrent changes during teardown. CloudFormation inventory alone cannot detect every out-of-band change or dependency. Check for external attachments and consumers before confirming.

### Contract for the provisioning implementation

- Set explicit [DeletionPolicy](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-attribute-deletionpolicy.html) values of `Snapshot` on RDS instances and `Retain` on buckets, repositories and standalone secrets. Keep data-bearing resources out of nested stacks. The script checks the deployed templates before submitting any deletion.
- Run `npm run test:teardown` for offline tests with simulated AWS responses. A live sandbox rehearsal is still required.

## Access boundary

Ship a reviewed provisioning policy with the command. Scope it to the target region, stack names and project resources where supported. Include CloudFormation, network and host provisioning, RDS, S3, ECR, Secrets Manager, SSM and scoped instance role/profile management. Restrict iam:PassRole to the intended EC2 role and service. Include first-use service-linked role creation for required services only. Add AWS budget permissions only when selected. Test the policy in a fresh account without administrator fallback.

The host pulls images and reads project runtime and migration secrets, never the master credential. Pass the migrator URL only to the migration process. A shared host role is a trust boundary across containers. Treat SSM command execution as host administrator access. Keep GitHub OIDC optional and disabled until branch protections, workflow review and exact repository trust are in place. Local deployment needs no GitHub administration.

## Implementation sequence and acceptance

| Slice             | Deliverable                                                                                                                                                                    | Proof                                                                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Runtime        | Extend the [Dockerfile](../Dockerfile), which currently ships only the API. Add a production SSR server, bundle its dependencies and test both processes.                      | A clean image migrates disposable PostgreSQL 18, serves SSR and supports sign-up and an authenticated task operation.                                                                                                                                |
| 2. Infrastructure | Add CloudFormation templates for core, storage and access. Parameterize names, CIDR, sizes, backup days and region. Keep the initial deployment independent of workers and CI. | Lint templates and inspect change sets. Wrong-account and conflicting-owner tests perform zero writes.                                                                                                                                               |
| 3. Runner         | Add scripts/deploy-aws.ts and the npm entry. Read stack outputs, manage the tunnel and run the release locally.                                                                | From a fresh account, verify that the command prints the correct records and passes every live check after manual entry. Test apex, subdomain, optional www and conflict handling. Run twice and verify stable IP, bucket, DB, credentials and data. |
| 4. Recovery       | Document failure output, redeploy by previous digest, and separate teardown with explicit account and resource confirmation.                                                   | Test expired login, denied permissions, failed migration, external DNS timeout and resume. Rehearse cleanup in a sandbox and inventory retained snapshots, secrets, bucket objects and remaining charges.                                            |

Keep SQS, Lambda, SAM, optional workers, AI credentials, automatic CI enablement and multi-host availability outside the first version.

## Acceptance test in a disposable AWS account

The test passes when the site works through its public hostname, a second release preserves data, and an independent inventory finds no unexpected resources or ongoing charges from the deployment. The deploy command and purge mode are planned features. Implement and test both offline before provisioning.

1. **Establish a baseline.** Include an unrelated test stack with a similar name and record its resource IDs. Verify the expected account, region and temporary provisioning identity. Configure a budget alert and verify its recipient. Save a timestamped inventory of regional and global resources, including existing DNS records. Use an unused hostname, a disposable stage and synthetic data throughout.
2. **Deploy from a clean checkout.** Record the commit, command, elapsed time, stack IDs, resource IDs and image digest. Save the generated Cloudflare records. Record any manual intervention beyond authentication and DNS as a gap in the deployment flow.
3. **Connect the domain manually.** Add the displayed records in Cloudflare with DNS only. Verify public resolution to the Elastic IP, an HTTP-to-HTTPS redirect, a valid certificate, the rendered homepage and /health.
4. **Exercise the application.** Sign up, create a recognizable task, sign out, sign back in and retrieve it. Use the runtime role to write and read a known S3 object. Verify its checksum and confirm anonymous reads fail.
5. **Repeat the deployment.** Make a visible change in the test checkout and run the same command. Verify the new page, changed image digest, existing login, saved task and object checksum. Compare resource IDs and counts with the first run. No DNS change should be needed.
6. **Retire the hostname first.** Remove only the records created for this test. Check authoritative DNS and allow cached answers to expire before releasing the Elastic IP.
7. **Preview and purge.** Save the deletion inventory. The proposed `--purge` mode must require an explicit disposable marker set at creation and separate confirmation of the exact target. Reject production targets, ambiguous ownership and anything in the baseline. Include retained resources from this run, even when their stacks have already gone. A normal teardown must still preserve data.
8. **Audit independently.** Compare service inventories with the baseline using read-only AWS calls independent of teardown. Verify the unrelated test stack and its resources remain unchanged. Check CloudFormation, EC2, EBS, public IPs, VPC components, RDS instances, snapshots and retained backups, S3 versions and multipart uploads, ECR images and repositories, secrets, logs and IAM resources. Record any pending deletions, owners and recheck dates. Review billing after usage data arrives and distinguish one-time test spend from continuing charges. Leave the test open while any unexpected resources or costs remain unexplained.

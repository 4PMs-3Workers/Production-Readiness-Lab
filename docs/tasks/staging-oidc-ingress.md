# OIDC-scoped staging SSH ingress

This is the activation follow-up to [staging CD](staging-cd.md), issues #44/#45.
A GitHub-hosted runner cannot reach a host whose SSH rule allows only the
operator's IP. The approved approach is OIDC and one runner IPv4 `/32` per job,
preserving the operator's rule and all existing application resources.

## Trust and ownership

- Only reviewed `workflow_dispatch` on `develop`, in the `staging` Environment,
  may obtain AWS credentials. Keep the existing publication, independent source
  review, expected-stable, SSH pinning/forced-command and rollout gates.
- Grant `id-token: write` only to the two deployment jobs, never source/PR jobs.
  Exchange the GitHub token using the pinned operational AWS SDK. Do not create
  AWS access-key secrets or write temporary AWS credentials to logs/artifacts.
- Provision a **new dedicated** security group. The role may authorize/revoke
  ingress only in that group; it cannot edit the existing application/admin
  group, attach groups, change egress, start services or change IAM. EC2 IAM
  authorizes these writes at group level; TCP 22 and public `/32` are enforced
  by reviewed client code, not an unsupported IAM port/CIDR condition.
- The operator attaches the new group to the intended primary EC2 interface
  while retaining all existing groups. The stack must not adopt/recreate the
  EC2 instance. Its only egress rule is AWS's localhost-only replacement for
  default unrestricted egress. Existing groups continue to supply egress.
- Before opening ingress, verify role account, group owner/purpose/repository,
  the single attached primary interface and instance, preserved original group,
  public destination, no existing ingress, and the loopback-only egress profile.
  Refuse stale/foreign ingress; do not delete it to make deployment succeed.

## Operation and uncertain outcomes

Record a private intent in `RUNNER_TEMP` before authorizing exactly TCP 22 from
the discovered public runner IPv4 `/32`. Tag the created rule with repository,
run, attempt and job ownership. Invoke the existing staging SSH client only
after independently observing the exact owned rule.

Remove only matching rule IDs in `finally`, including an authorize response
lost after AWS committed it, SSH failure, and Python interruption. A separate
`always()` cleanup step checks the same private intent as a second opportunity.
Never adopt/delete an operator's existing rule with the same CIDR. Inspection
failure is not evidence of absence. Refusal or cleanup failure keeps CI red;
a host operation may already have completed and must be inspected before retry.

A killed/lost runner can defeat both cleanup paths. Security group rules have
no automatic TTL. Do not claim guaranteed timed expiry: retain ownership tags,
refuse orphaned rules at the next open, and document explicit operator cleanup.
No credentials or raw tokens belong in network receipts or uploaded evidence.

## Provisioning and verification

The PR supplies a reviewable CloudFormation template and activation instructions.
Creating IAM/the dedicated group and attaching it are separate operator actions;
the PR and its tests do not provision AWS or touch the existing EC2 deployment.
The exact OIDC subject must match the repository's actual subject format,
including immutable owner/repository IDs where enabled, and `environment:staging`.
Retain Environment deployment restrictions to `develop`.

Unit tests must exercise actual helper behavior with an explicit AWS fake and
SDK request validation, including ownership refusal, duplicate/manual rules,
lost authorize/revoke responses, cleanup failures, SSH failure/interruption,
and preservation of unrelated rules. Workflow tests assert permissions and
ordering for deploy and rollback. These tests are not real AWS acceptance.
Activation still requires OIDC assumption, real ingress creation/removal,
immutable SSH deploy/health/business verification, data comparison and isolated
rollback on the provisioned target. Preserve failed activation evidence.

Sources: [GitHub OIDC on AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws),
[EC2 IAM actions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonec2.html),
[CloudFormation security groups](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ec2-securitygroup.html).

## Operator activation after review

The existing `static` ingress mode remains the default. Partially populated AWS
settings without explicit `aws-oidc` mode refuse; no silent fallback opens SSH.
This is commercial AWS, public IPv4, port 22 only. DNS destinations, alternate
ports and private networking continue to use the existing static transport.
The request and immutable handoff are unchanged on both sides of SSH; the EC2
controller does not need a source update solely for this runner-side feature.

1. Keep CD disabled while provisioning if another operator could dispatch it.
   Verify no lifecycle operation is pending before any retry. Preserve the
   current canonical stable and the existing application/admin security group.
2. Read the repository's actual OIDC settings with an administrative GitHub CLI:

   ```sh
   gh api repos/OWNER/REPO/actions/oidc/customization/sub
   ```

   Confirm default subjects and read `sub_claim_prefix`, including immutable IDs
   when `use_immutable_subject` is true. Append `:environment:staging` to that
   exact prefix. Do not guess the old name-only format for a new repository or
   replace the subject with `repo:OWNER/*`. Custom subject templates require
   a separately reviewed trust policy, not a broad wildcard in this template.

3. In the intended AWS account/region, identify the EC2's VPC and original group
   IDs. If `token.actions.githubusercontent.com` already exists in IAM identity
   providers, record its ARN; the stack must reuse it. Inspect the complete
   [template](../../tools/infra/staging/oidc-ingress.template.json) and validate it:

   ```sh
   aws cloudformation validate-template \
     --template-body file://tools/infra/staging/oidc-ingress.template.json
   ```

   Create a CloudFormation change set for a new stack (for example,
   `prl-staging-ingress`). Supply `VpcId`, `GitHubRepository`, the exact
   `GitHubOidcSubject`, and `ExistingOidcProviderArn` if present. Review the
   changes: only a new group, a role, and optionally the OIDC provider. The
   required capability is `CAPABILITY_IAM`. Execute only the reviewed change
   set. Do not update/import the existing EC2 or original group into this stack.

4. Verify the stack outputs `RunnerSecurityGroupId`, `RunnerRoleArn` and
   `GitHubOidcSubject`. Attach the new group to the intended primary network
   interface using EC2's **Change security groups**, retaining **all** existing
   groups. Compare the entire before/after group list: the sole addition must
   be the new group. Keep the operator's existing SSH `/32` and application
   rules. The role has no attachment permission; this is a separate operator
   action. Confirm the new group is not attached anywhere else.
5. Add these nonsecret variables to the existing `staging` Environment:

   | Variable                                  | Value                         |
   | ----------------------------------------- | ----------------------------- |
   | `STAGING_SSH_INGRESS_MODE`                | `aws-oidc`                    |
   | `STAGING_AWS_ROLE_ARN`                    | Stack `RunnerRoleArn`         |
   | `STAGING_AWS_REGION`                      | The selected region           |
   | `STAGING_AWS_SECURITY_GROUP_ID`           | Stack `RunnerSecurityGroupId` |
   | `STAGING_AWS_PROTECTED_SECURITY_GROUP_ID` | The preserved original group  |
   | `STAGING_AWS_INSTANCE_ID`                 | The intended EC2 instance     |
   | `STAGING_AWS_OIDC_SUBJECT`                | Stack `GitHubOidcSubject`     |

   Keep `STAGING_SSH_DESTINATION` as the intended public IPv4 and dedicated user,
   and `STAGING_SSH_PORT=22`. Keep host pins, the restricted key and branch/source
   controls. No AWS access-key secret is required. Re-enable the existing CD flag
   only after review of those inputs; the host's isolation and stable gates remain.

6. Dispatch a **new** immutable release from reviewed `develop`, naming the
   actual stable predecessor. Rerunning a pre-feature workflow uses its old
   code and cannot gain this transport. Check both job logs and canonical host
   state. Network records report `identity`, `preflight`, `opened` (TCP 22,
   prefix length 32), and verified `closed`. The SSH Result remains authoritative
   for service state. Compare protected app identities/health and demo records;
   then run the existing isolated staging rollback workflow and compare again.
7. In AWS, independently confirm no ingress remains in the dedicated group and
   the original group/attachment set is preserved. CI/unit success alone is not
   real AWS/EC2 activation evidence.

### Failure and orphan procedure

The private intent contains account, region, group, repository, run/attempt/job
and runner CIDR, but no AWS/SSH tokens. It precedes the authorize request, so
cleanup can find an owned rule even if the authorize response was lost. Cleanup
uses exact rule IDs and full ownership/shape checks, then independently reads
back absence. A failed revoke is successful cleanup only if absence is observed;
failed inspection always remains red. A cleanup error can follow a successful
host deployment: inspect canonical state before replaying any request.

If the runner is killed/lost, inspect the dedicated group's rules in AWS.
Locate the exact `prl:purpose=prl-staging-cd-ingress`, `prl:repository` and
`prl:job=RUN-ATTEMPT-JOB` tags from the failed run. Check that the rule is inbound
TCP 22, one public IPv4 `/32`, and belongs to that group/account/region. Confirm
the corresponding job is terminal and inspect host state. Remove only that
reviewed rule ID and re-read AWS rules before another deployment. Do not delete
by CIDR, remove unrelated rules, change the operator allowlist or edit release
state. The next open refuses any residual ingress instead of silently adopting
or deleting it. There is no claim of automatic TTL or cleanup after total runner
loss; an operator must handle this path.

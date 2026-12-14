/** Composer adapter for one pending tool-approval waterfall. */
import { useState } from 'react'
import { RiskConfirmation } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ApprovalComposerProps } from './contract/slots.ts'
import { isDestructiveApproval } from './danger.ts'

/**
 * Render the shared card using the tool approval's one-shot decision policy.
 * Destructive commands additionally gate the allow answer behind an explicit
 * risk acknowledgement; refusing or cancelling never answers the request.
 * @param props Selector-matched request and standard Slot props.
 * @returns The approval composer takeover.
 */
export function ApprovalPanel(props: ApprovalComposerProps) {
  // One decision lifecycle per request: a replacement request starts fresh.
  return <ApprovalDecision key={props.matched.key} {...props} />
}

function ApprovalDecision(props: ApprovalComposerProps) {
  const approval = props.matched
  const reason = approval.displayReason === undefined ? approval.reason : props.resolveReason(approval.displayReason)
  const destructive = isDestructiveApproval(approval.toolName, reason ?? approval.reason)
  const [confirming, setConfirming] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  // The card locks its buttons when Allow opens the confirmation; bumping the
  // request key remounts it unlocked after a cancel or a failed answer.
  const [epoch, setEpoch] = useState(0)
  const cancel = (): void => {
    setConfirming(false)
    setAcknowledged(false)
    setEpoch(value => value + 1)
  }
  const confirm = (): void => {
    setConfirming(false)
    setAcknowledged(false)
    void approval.answer('allowed-once').catch(() => { setEpoch(value => value + 1) })
  }
  return (
    <>
      {props.renderFactorySlot('conversation.approval.card', {
        requestKey: epoch === 0 ? approval.key : `${approval.key}:${String(epoch)}`,
        title: reason ?? props.t('escalation', { toolName: approval.toolName }),
        ...(destructive
          ? {
            description: props.t('danger.description'),
            warning: { label: props.t('danger.label'), title: props.t('danger.title'), detail: props.t('danger.detail') },
            allowLabel: props.t('danger.allowLabel'),
          }
          : {}),
        ...(approval.callId === undefined ? {} : { callId: approval.callId }),
        canAnswer: () => approval.answerable,
        onAllow: destructive
          ? async () => { setAcknowledged(false); setConfirming(true) }
          : () => approval.answer('allowed-once'),
        onReject: () => approval.answer('rejected'),
      })}
      {destructive && (
        <RiskConfirmation
          open={confirming}
          title={props.t('danger.confirmTitle')}
          description={props.t('danger.confirmDescription')}
          acknowledgeLabel={props.t('danger.acknowledge')}
          cancelLabel={props.t('cancel')}
          closeLabel={props.t('close')}
          confirmLabel={props.t('danger.confirmAllow')}
          acknowledged={acknowledged}
          onAcknowledgedChange={setAcknowledged}
          onCancel={cancel}
          onConfirm={confirm}
        />
      )}
    </>
  )
}

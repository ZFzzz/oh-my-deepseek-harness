/** Durable settings namespace for product-wide GUI onboarding facts. */
export const WELCOME_NOTICE_SETTINGS_NAMESPACE = 'ui-settings-general'

/** Field storing the last welcome notice version the user acknowledged. */
export const WELCOME_NOTICE_ACK_FIELD = 'welcomeNoticeVersion'

/**
 * Bump only when the notice changes materially and every user should see it
 * again. The acknowledgement is compared for exact equality.
 */
export const WELCOME_NOTICE_VERSION = '2026-09-28.1'

/** Durable settings namespace holding the setup wizard's acknowledgement. */
export const SETUP_WIZARD_SETTINGS_NAMESPACE = 'ui-settings-models'

/** Field storing the last setup-wizard version the user acknowledged. */
export const SETUP_WIZARD_ACK_FIELD = 'setupWizardVersion'

/**
 * Bump only when the wizard changes materially and every unconfigured user
 * should see it again. The acknowledgement is compared for exact equality.
 */
export const SETUP_WIZARD_VERSION = '2026-11-14.1'

package com.ooro.driver

import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class SupportTicketFormTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val draft = "Display goes dark during the ride"

    @Test fun pendingAndFailedSubmissionPreserveTheDriversDescription() {
        val submitting = mutableStateOf(false)
        val sent = mutableListOf<String>()
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            MaterialTheme { SupportTicketForm(submitting.value, null, { _, text -> sent.add(text); submitting.value = true }, {}) }
        } }
        compose.onNodeWithTag("support-description").performTextInput(draft)
        compose.onNodeWithTag("support-submit").performScrollTo().performClick()
        compose.onNodeWithTag("support-description").assertTextContains(draft)
        compose.onNodeWithTag("support-submit").assertIsNotEnabled()
        compose.runOnIdle { submitting.value = false } // The request failed; no success receipt.
        compose.onNodeWithTag("support-description").assertTextContains(draft)
        compose.onNodeWithTag("support-submit").assertIsEnabled()
        assertEquals(listOf(draft), sent)
    }

    @Test fun onlyTheConfirmedSubmittedDraftIsCleared() {
        val receipt = mutableStateOf<SupportSubmission?>(null)
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            MaterialTheme { SupportTicketForm(false, receipt.value, { _, text -> receipt.value = SupportSubmission("ticket", text) }, { receipt.value = null }) }
        } }
        compose.onNodeWithTag("support-description").performTextInput(draft)
        compose.onNodeWithTag("support-submit").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("support-description").assert(SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString("")))
    }

    @Test fun aLateSuccessCannotEraseANewerDraft() {
        val receipt = mutableStateOf<SupportSubmission?>(null)
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            MaterialTheme { SupportTicketForm(false, receipt.value, { _, _ -> }, { receipt.value = null }) }
        } }
        val replacement = "A different issue after reconnecting"
        compose.onNodeWithTag("support-description").performTextInput(replacement)
        compose.runOnIdle { receipt.value = SupportSubmission("older-ticket", draft) }
        compose.waitForIdle()
        compose.onNodeWithTag("support-description").assertTextContains(replacement)
    }
}

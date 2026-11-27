package ru.trioz.connect
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config as RoboConfig

@RunWith(RobolectricTestRunner::class)
@RoboConfig(sdk = [34], manifest = RoboConfig.NONE)
class OriginPolicyTest {
    @Test fun messengerRootAndAliasAllowed() {
        assertTrue(Config.isAllowedPath("/"))
        assertTrue(Config.isAllowedPath("/connect"))
        assertFalse(Config.isAllowedPath("/projects"))
    }
    @Test fun ownHttpsOriginAccepted() { assertTrue(Config.isTrustedOrigin(Config.appUrl + "/connect")) }
    @Test fun suffixHostRejected() {
        val base = java.net.URI(Config.appUrl)
        assertFalse(Config.isTrustedOrigin("https://${base.host}.evil.example/connect"))
    }
    @Test fun credentialsRejected() {
        val base = java.net.URI(Config.appUrl)
        val withCredentials = java.net.URI("https", "user", base.host, base.port, "/", null, null).toString()
        assertFalse(Config.isTrustedOrigin(withCredentials)); assertTrue(Config.isExternal(withCredentials))
    }
    @Test fun differentPortRejected() {
        val base = java.net.URI(Config.appUrl)
        val otherPort = if (base.port == 444) 445 else 444
        assertFalse(Config.isTrustedOrigin(java.net.URI("https", null, base.host, otherPort, "/", null, null).toString()))
    }
    @Test fun httpRejected() {
        val base = java.net.URI(Config.appUrl)
        val insecure = java.net.URI("http", null, base.host, 443, "/", null, null).toString()
        assertFalse(Config.isTrustedOrigin(insecure)); assertTrue(Config.isExternal(insecure))
    }
    @Test fun explicitPortAccepted() {
        val base = java.net.URI(Config.appUrl)
        val port = if (base.port == -1) 443 else base.port
        assertTrue(Config.isTrustedOrigin(java.net.URI("https", null, base.host, port, "/", null, null).toString()))
    }
    @Test fun javascriptRejected() { assertFalse(Config.isTrustedOrigin("javascript:alert(1)")) }
}

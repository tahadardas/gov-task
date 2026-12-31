package gov.taskmgmt.app.core.crypto

import gov.taskmgmt.app.network.Identity
import kotlinx.serialization.json.*
import java.security.MessageDigest
import java.util.Base64

object RenewalRules {
    fun self(actor: Identity, cert: JsonObject, mlsKey: String, authSpki: String) {
        fun text(name: String) = cert.getValue(name).jsonPrimitive.content
        require(text("device_id") == actor.deviceId && text("user_id") == actor.userId && text("mls_key") == mlsKey)
        require(MessageDigest.isEqual(Base64.getDecoder().decode(text("auth_key")), Base64.getDecoder().decode(authSpki)))
        require(cert.getValue("admin").jsonPrimitive.boolean == (actor.role in setOf("principal", "manager")) && !cert.getValue("managed").jsonPrimitive.boolean) {
            "Certificate role/personal-device binding differs from authenticated actor."
        }
    }
}

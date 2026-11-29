"""Creates a local self-signed HTTPS certificate so phones on the same Wi-Fi can use the microphone
on the calling page (browsers allow the mic only on https pages, or on localhost).
Usage: python tools/make_cert.py <lan-ip>   -> writes certs/sahaaya.crt and certs/sahaaya.key"""
import datetime
import ipaddress
import os
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

ip = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "certs")
os.makedirs(out, exist_ok=True)
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Sahaaya local")])
now = datetime.datetime.now(datetime.timezone.utc)
alt = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1")), x509.IPAddress(ipaddress.ip_address(ip))]
cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName(alt), critical=False)
        .sign(key, hashes.SHA256()))
open(os.path.join(out, "sahaaya.key"), "wb").write(key.private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()))
open(os.path.join(out, "sahaaya.crt"), "wb").write(cert.public_bytes(serialization.Encoding.PEM))
print("certificate for", ip, "written to", out)

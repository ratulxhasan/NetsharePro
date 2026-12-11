import struct
import tempfile
import unittest
from pathlib import Path

from modules.network_analyzer import NetworkAnalyzer


class TestNetworkAnalyzer(unittest.TestCase):
    def test_pcap_parser(self):
        # Build minimal valid little-endian libpcap with 1 Ethernet+IPv4+TCP packet
        global_hdr = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 1)
        eth = b"\x00" * 12 + b"\x08\x00"
        ip = bytearray(20)
        ip[0] = 0x45
        ip[9] = 6  # TCP
        ip[12:16] = bytes([192, 168, 1, 10])
        ip[16:20] = bytes([93, 184, 216, 34])
        pkt = eth + bytes(ip)
        pkt_hdr = struct.pack("<IIII", 1700000000, 123456, len(pkt), len(pkt))

        with tempfile.TemporaryDirectory() as tmp:
            pcap_file = Path(tmp) / "sample.pcap"
            pcap_file.write_bytes(global_hdr + pkt_hdr + pkt)
            result = NetworkAnalyzer.analyze_pcap(pcap_file)
            self.assertEqual(result["packet_count"], 1)
            self.assertEqual(result["protocols"]["TCP"], 1)
            self.assertEqual(result["sample_packets"][0]["src"], "192.168.1.10")

    def test_interface_classification(self):
        from core.network import _classify_interface

        self.assertEqual(_classify_interface("ap0"), "hotspot")
        self.assertEqual(_classify_interface("swlan0"), "hotspot")
        self.assertEqual(_classify_interface("wlan0"), "wifi")
        self.assertEqual(_classify_interface("rmnet_data0"), "cellular")
        self.assertEqual(_classify_interface("lo"), "loopback")


if __name__ == "__main__":
    unittest.main()

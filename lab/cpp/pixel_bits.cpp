#include <cstdio>
#include <iostream>
#include <print>
#include <sstream>
#include <string>

using namespace std;

int readBit(int channel) {
    return channel & 1;
}

int writeBit(int channel, int bit) {
    // 254 is 11111110 in binary. It clears the last bit before we set it.
    return (channel & 254) | bit;
}

int main() {
    print("Enter a color channel (0-255) and a bit (0 or 1): ");
    string line;
    getline(cin, line);
    istringstream input(line);
    int channel, bit;
    char extra;
    if (!(input >> channel >> bit) || (input >> extra) ||
        channel < 0 || channel > 255 || bit < 0 || bit > 1) {
        println(stderr, "Expected a channel from 0 to 255 and a bit of 0 or 1.");
        return 1;
    }

    const int updated = writeBit(channel, bit);
    println("Updated channel: {}", updated);
    println("Stored bit: {}", readBit(updated));
}

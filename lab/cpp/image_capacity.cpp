#include <algorithm>
#include <cstdio>
#include <iostream>
#include <print>
#include <sstream>
#include <string>

using namespace std;

int capacityAfterEncryption(int opaquePixels) {
    // Each opaque pixel stores one bit in each of its three color channels.
    const int storageBytes = opaquePixels * 3 / 8;
    const int headerBytes = 36;
    const int authenticationTagBytes = 16;
    return max(0, storageBytes - headerBytes - authenticationTagBytes);
}

int textCapacity(int opaquePixels) {
    // The Payload module also stores a type byte and two filename-length bytes.
    const int contentPrefixBytes = 3;
    return max(0, capacityAfterEncryption(opaquePixels) - contentPrefixBytes);
}

int main() {
    print("Enter the width and height of a fully opaque image (e.g. 800 600): ");
    string line;
    getline(cin, line);
    istringstream input(line);
    int width, height;
    char extra;
    if (!(input >> width >> height) || (input >> extra) ||
        width < 1 || width > 8192 || height < 1 || height > 8192) {
        println(stderr, "Enter two whole numbers between 1 and 8192.");
        return 1;
    }

    const int pixels = width * height;
    if (pixels > 16'000'000) {
        println(stderr, "The image must have at most 16 million pixels.");
        return 1;
    }

    println("Text capacity: {} UTF-8 bytes", textCapacity(pixels));
    println("Hidden image capacity: {} bytes", capacityAfterEncryption(pixels));
}

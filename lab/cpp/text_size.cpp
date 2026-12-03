#include <cstdio>
#include <iostream>
#include <print>
#include <sstream>
#include <string>

using namespace std;

size_t textBytes(const string& text) {
    // With UTF-8 input, a character can occupy more than one byte.
    return text.size();
}

bool textFits(const string& text, size_t capacityBytes) {
    return textBytes(text) <= capacityBytes;
}

int main() {
    print("Enter one line of UTF-8 text: ");
    string text;
    getline(cin, text);

    print("Enter the available capacity in bytes: ");
    string line;
    getline(cin, line);
    istringstream input(line);
    int capacity;
    char extra;
    if (!(input >> capacity) || capacity < 0 || (input >> extra)) {
        println(stderr, "Enter a nonnegative whole number of bytes.");
        return 1;
    }

    println("Text size: {} UTF-8 bytes", textBytes(text));
    if (textFits(text, capacity)) {
        println("The text fits.");
    } else {
        println("The text is too large.");
    }
}

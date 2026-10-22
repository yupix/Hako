// sqlx::migrate! はマイグレーションを埋め込むので、migrations/ の追加・変更で再ビルドさせる
fn main() {
    println!("cargo:rerun-if-changed=migrations");
}
